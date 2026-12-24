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

function assemblyResponse(responseResolves: AttNetworkResponseResolve[] | AttNetworkResponseResolve[][], attConditions: AttConditions = []) {
    const groups = Array.isArray(responseResolves[0])
        ? responseResolves as AttNetworkResponseResolve[][]
        : [responseResolves as AttNetworkResponseResolve[]];
    return groups.map((group, idx) => {
        const urlItemConditions: AttConditionItem[] | undefined = attConditions[idx];
        if (urlItemConditions !== undefined && !Array.isArray(urlItemConditions)) {
            throw new ZkAttestationError('00005', `attConditions[${idx}] must be an array`);
        }
        const conditions = Array.isArray(urlItemConditions) ? urlItemConditions : [];
        // A condition naming a field with no matching responseResolve would
        // otherwise be silently dropped, producing a weaker proof than requested.
        for (const cond of conditions) {
            if (!cond || typeof cond !== 'object' || Array.isArray(cond) ||
                typeof cond.op !== 'string' || cond.op.trim() === '') {
                throw new ZkAttestationError('00005', `attConditions[${idx}] contains a missing or invalid condition operator`);
            }
            const condKey = isMatchOneCondition(cond) ? cond.key : cond.field;
            if (!group.some(rR => rR.keyName === condKey)) {
                throw new ZkAttestationError('00005', `attConditions[${idx}] references unknown field "${condKey}": no responseResolve with that keyName`);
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
                        type: cond.type,
                        op: cond.op,
                        field: cond.field,
                        subconditions: cond.value,
                    };
                }
                return {
                    field: _getField(parsePath, cond.op, parseType),
                    reveal_id: keyName,
                    op: _getOp(cond.op),
                    type: _getType(cond.op),
                    value: cond.value ?? '',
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

