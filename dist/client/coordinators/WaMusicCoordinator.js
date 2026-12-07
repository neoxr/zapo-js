"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.createMusicCoordinator = createMusicCoordinator;
const WaMusicClient_1 = require("../../message/music/WaMusicClient.js");
const client_1 = require("../../transport/node/mex/client.js");
function phoneFromJid(jid) {
    if (!jid)
        return null;
    const user = jid.split('@')[0]?.split(':')[0] ?? '';
    return /^\d+$/.test(user) ? user : null;
}
async function loadOhaiKeyConfig(mexSocket) {
    const data = await (0, client_1.runMexQuery)(mexSocket, 'FetchOHAIKeyConfig', {});
    const configs = data?.xwa2_ohai_configurations?.ohai_configs ?? [];
    let best = null;
    for (const config of configs) {
        const expiration = Number.parseInt(config.expiration_date ?? '', 10);
        const updated = Number.parseInt(config.last_updated_time ?? '', 10);
        if (!Number.isSafeInteger(expiration) || !Number.isSafeInteger(updated))
            continue;
        if (best && best.expirationDate > expiration)
            continue;
        if (config.aead_id === undefined ||
            config.kdf_id === undefined ||
            config.kem_id === undefined ||
            config.key_id === undefined ||
            !config.public_key) {
            continue;
        }
        best = {
            aeadId: config.aead_id,
            kdfId: config.kdf_id,
            kemId: config.kem_id,
            keyId: config.key_id,
            expirationDate: expiration,
            publicKey: new Uint8Array(Buffer.from(config.public_key, 'hex'))
        };
    }
    return best;
}
function createMusicCoordinator(options) {
    const { mexSocket, getMeJid, sendMessage, isOhaiNewVipHeaderEnabled, ...clientOptions } = options;
    const client = new WaMusicClient_1.WaMusicClient({
        ...clientOptions,
        fetchOhaiKeyConfig: () => loadOhaiKeyConfig(mexSocket),
        getPhoneNumber: () => phoneFromJid(getMeJid()),
        ohaiNewVipHeader: isOhaiNewVipHeaderEnabled?.() ?? true
    });
    const buildMessage = (track, clip) => client.buildMusicMessage(track, clip);
    return {
        search: (searchOptions) => client.search(searchOptions),
        reportCreation: (usage) => client.reportCreation(usage),
        buildMessage,
        send: async (jid, track, clip) => sendMessage(jid, await buildMessage(track, clip))
    };
}
