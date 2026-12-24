import { AttConditionExpansion, AttConditionItem, AttConditions, AttNetworkRequest, AttNetworkResponseResolve, SignedAttRequest, StartAttestationOptions } from './index.d';
import { AlgorithmUrls } from './classes/AlgorithmUrls';
import { ZkAttestationError } from './classes/Error';
import { normalizeRequestId } from './utils/requestId';
type AssemblyOptions = Pick<Required<StartAttestationOptions>, 'proveLargeData' | 'offlineTimeout'>;

export function assemblyParams(att: SignedAttRequest, algorithmUrls: AlgorithmUrls, options: AssemblyOptions) {
    let { primusMpcUrl, primusProxyUrl, proxyUrl } = algorithmUrls
    let padoUrl = primusProxyUrl;
    let modelType = "proxytls";
    const { attRequest: { request, responseResolves, attMode, userAddress, appId, additionParams, sslCipher, noProxy, requestInterval, attConditions, requestid: inputRequestId, allJsonResponseFlag }, appSignature } = att
    const requestUrl = Array.isArray(request) ? request[0].url : request.url;
    let host = new URL(requestUrl).host;
    const requestid = normalizeRequestId(inputRequestId);
    if (attMode?.algorithmType === "mpctls") {
        padoUrl = primusMpcUrl;
        modelType = "mpctls"
        if (noProxy) {
            proxyUrl = ""; // only supported under mpctls model
        }
    }
    // console.log('assemblyParams', padoUrl, proxyUrl, modelType);
    let timestamp = (+ new Date()).toString();
    const attestationParams = {
        source: "source", // not empty
        requestid,
        getAllJsonResponse: allJsonResponseFlag === 'true' ? 'true' : 'false',
        padoUrl,
        proxyUrl,
        getdatatime: timestamp,
        credVersion: "1.0.5",
        modelType, // one of [mpctls, proxytls]
        user: {
            userid: "0",
            address: userAddress,
            token: "",
        },
        authUseridHash: "",
        appParameters: {
            appId: appId,
            appSignParameters: JSON.stringify(att.attRequest),
            appSignature: appSignature,
            additionParams: additionParams || ''
        },
        reqType: "web",
        host,
        requests: assemblyRequest(request),
        responses: assemblyResponse(responseResolves, attConditions),
        templateId: "",
        padoExtensionVersion: "0.3.21",
        cipher: sslCipher,
        requestIntervalMs: String(requestInterval),
        proveLargeData: String(options.proveLargeData),
        offlineTimeout: String(options.offlineTimeout),
    };
    // console.log('attestationParams====', JSON.stringify(attestationParams));
    return attestationParams;
}

function assemblyRequest(request: AttNetworkRequest | AttNetworkRequest[]) {
    const requests = Array.isArray(request) ? request : [request]
    return requests.map(({ url, header, method, body }, idx) => ({
        url,
        method,
        headers: {
            ...header,
            'Accept-Encoding': 'identity',
        },
        body,
        name: `${url}-${idx}`
    }))
}

function _getField(parsePath: string, op?: string, parseType?: string) {
    const formatPath = parseType === 'html' && !parsePath.endsWith('?')
        ? `${parsePath}?`
        : parsePath;
    if (op === "SHA256_EX") {
        return { "type": "FIELD_ARITHMETIC", "op": "SHA256", "field": formatPath };
    } else if (op === "SHA256_WITH_SALT") {
        return { "type": "FIELD_ARITHMETIC", "op": "SHA256_WITH_SALT", "field": formatPath };
    }
    return formatPath;
}
function _getOp(op?: string) {
    if (op === "SHA256_EX") {
        return "REVEAL_HEX_STRING";
    } else if (op === "SHA256_WITH_SALT") {
        return "REVEAL_SALTTED_HASH";
    }
    return op ? op: 'REVEAL_STRING';
}
function _getType(op?: string) {
    if (['>', '>=', '=', '!=', '<', '<=', 'STREQ', 'STRNEQ', 'STRCASEEQ', 'STRCASENEQ'].includes(op ?? '')) {
        return 'FIELD_RANGE';
    } else if (op === 'SHA256') {
        return "FIELD_VALUE"
    }
    return "FIELD_REVEAL"
}

function isMatchOneCondition(condition: AttConditionItem): condition is AttConditionExpansion {
    return condition.op === 'MATCH_ONE';
}

// Every op in AttConditionOp. Anything else (empty, missing, typo'd,
// wrong case) must be rejected: _getOp/_getType would otherwise turn it
// into a raw FIELD_REVEAL of the field the condition was meant to guard.
const CONDITION_OPS = [
    'SHA256_EX', 'SHA256_WITH_SALT', 'SHA256', 'REVEAL_STRING',
    'STREQ', 'STRNEQ', 'STRCASEEQ', 'STRCASENEQ', 'MATCH_ONE',
    '>', '>=', '=', '!=', '<', '<=',
];
// Ops that compare against a caller-supplied value; without one the
// comparison is meaningless, so a missing value is malformed, not ''.
const VALUE_REQUIRED_OPS = ['>', '>=', '=', '!=', '<', '<=', 'STREQ', 'STRNEQ', 'STRCASEEQ', 'STRCASENEQ'];

// Format an untrusted value for an error message without ever throwing
// (Symbol / null-prototype object / throwing toString) or echoing an
// unbounded string back into logs.
function describeValue(value: unknown): string {
    if (typeof value === 'string') return value.length > 64 ? `${value.slice(0, 64)}...` : value;
    if (value === null || value === undefined) return String(value);
    return typeof value;
}

function invalidCondition(idx: number, detail: string): ZkAttestationError {
    return new ZkAttestationError('00005', `Invalid attConditions[${idx}]: ${detail}`);
}

// Validate one condition and return its normalized comparison value
// (undefined for MATCH_ONE, whose value is the subcondition list).
function validateCondition(cond: AttConditionItem, idx: number): string | undefined {
    if (!cond || typeof cond !== 'object' || Array.isArray(cond)) {
        throw invalidCondition(idx, 'each condition must be an object');
    }
    if (typeof cond.op !== 'string' || !CONDITION_OPS.includes(cond.op)) {
        throw invalidCondition(idx, `unsupported op "${describeValue(cond.op)}"`);
    }
    if (isMatchOneCondition(cond)) {
        if (typeof cond.key !== 'string' || cond.key === '') {
            throw invalidCondition(idx, 'MATCH_ONE condition requires a non-empty key');
        }
        if (typeof cond.field !== 'string' || cond.field === '') {
            throw invalidCondition(idx, 'MATCH_ONE condition requires a non-empty field');
        }
        if (!Array.isArray(cond.value) || cond.value.length === 0) {
            throw invalidCondition(idx, 'MATCH_ONE condition requires a non-empty subcondition list');
        }
        for (const sub of cond.value) {
            // Subconditions are field conditions; a nested MATCH_ONE or an
            // empty/unknown op would reach the algorithm unvalidated.
            if (!sub || typeof sub !== 'object' || Array.isArray(sub)
                || typeof sub.op !== 'string' || sub.op === 'MATCH_ONE' || !CONDITION_OPS.includes(sub.op)
                || typeof sub.field !== 'string' || sub.field === '') {
                throw invalidCondition(idx, 'MATCH_ONE subconditions require a field and a supported op');
            }
            normalizeConditionValue(sub.op, sub.value, idx);
        }
        return undefined;
    }
    if (typeof cond.field !== 'string' || cond.field === '') {
        throw invalidCondition(idx, 'each condition requires a non-empty field');
    }
    return normalizeConditionValue(cond.op, cond.value, idx);
}

function normalizeConditionValue(op: string, value: unknown, idx: number): string {
    if (value === undefined || value === null) {
        if (VALUE_REQUIRED_OPS.includes(op)) {
            throw invalidCondition(idx, `op "${op}" requires a value`);
        }
        return '';
    }
    if (typeof value === 'string') return value;
    // A backend signer may emit a JSON number/boolean; normalize it to the
    // string form the algorithm expects instead of passing it through raw.
    if (typeof value === 'number' || typeof value === 'boolean') return String(value);
    throw invalidCondition(idx, `op "${op}" value must be a string`);
}

function assemblyResponse(responseResolves: AttNetworkResponseResolve[] | AttNetworkResponseResolve[][], attConditions: AttConditions | null = []) {
    const groups = Array.isArray(responseResolves[0])
        ? responseResolves as AttNetworkResponseResolve[][]
        : [responseResolves as AttNetworkResponseResolve[]];
    // null is accepted as "no conditions" elsewhere in validation; any
    // other non-array shape (e.g. a flat condition list missing one level
    // of nesting) carries condition intent that must not silently drop
    // into a raw reveal of every field.
    const conditionGroups = attConditions ?? [];
    if (!Array.isArray(conditionGroups)) {
        throw new ZkAttestationError('00005', 'attConditions must be an array of condition groups');
    }
    if (conditionGroups.length > groups.length) {
        throw new ZkAttestationError('00005', `attConditions has ${conditionGroups.length} groups but there are only ${groups.length} responseResolve group(s); extra conditions would be dropped`);
    }
    return groups.map((group, idx) => {
        const urlItemConditions = conditionGroups[idx] as AttConditionItem[] | null | undefined;
        if (urlItemConditions !== undefined && urlItemConditions !== null && !Array.isArray(urlItemConditions)) {
            throw invalidCondition(idx, 'each attConditions group must be an array of conditions');
        }
        const conditions = Array.isArray(urlItemConditions) ? urlItemConditions : [];
        const normalizedValues = new Map<AttConditionItem, string | undefined>();
        for (const cond of conditions) {
            normalizedValues.set(cond, validateCondition(cond, idx));
            const condKey = isMatchOneCondition(cond) ? cond.key : cond.field;
            // A condition naming a field with no matching responseResolve would
            // otherwise be silently dropped, producing a weaker proof than requested.
            if (!group.some(rR => rR.keyName === condKey)) {
                throw new ZkAttestationError('00005', `attConditions[${idx}] references unknown field "${describeValue(condKey)}": no responseResolve with that keyName`);
            }
        }
        const subconditions = group.flatMap(rR => {
            const { keyName, parsePath, parseType } = rR;
            // Emit one subcondition per condition so multiple conditions on the
            // same field (e.g. balance > 10 AND balance < 20) are all applied.
            const matchingConditions = conditions.filter(cond =>
                isMatchOneCondition(cond) ? cond.key === keyName : cond.field === keyName
            );
            if (matchingConditions.length === 0) {
                return [{
                    field: _getField(parsePath, '', parseType),
                    reveal_id: keyName,
                    op: _getOp(''),
                    type: _getType(''),
                    value: '',
                }];
            }
            return matchingConditions.map(cond => {
                if (isMatchOneCondition(cond)) {
                    return {
                        type: 'CONDITION_EXPANSION',
                        op: cond.op,
                        field: cond.field,
                        // Clone rather than pass through, so normalized
                        // values are emitted without mutating the caller's
                        // condition objects.
                        subconditions: cond.value.map(sub => ({
                            ...sub,
                            value: normalizeConditionValue(sub.op, sub.value, idx),
                        })),
                    };
                }
                return {
                    field: _getField(parsePath, cond.op, parseType),
                    reveal_id: keyName,
                    op: _getOp(cond.op),
                    type: _getType(cond.op),
                    value: normalizedValues.get(cond) ?? '',
                };
            });
        });

        return {
            conditions: {
                type: "CONDITION_EXPANSION",
                op: "BOOLEAN_AND",
                // op:  Array.isArray(responseResolves[0])?"BOOLEAN_AND": "&",
                subconditions,
            },
        };
    });
}

