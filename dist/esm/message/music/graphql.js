import { decapsulateResponse, encapsulateRequest, encodeBhttpRequest } from '../music/ohttp.js';
/**
 * GraphQL transport for WhatsApp's music backend (`acs.whatsapp.com/graphql`),
 * mirroring WA Web's `WAWebMusicGraphQLRequest`. Requests carry an ACS credential
 * and travel either directly or through the OHAI (Oblivious HTTP) relay.
 */
export const MUSIC_GRAPHQL_URL = 'https://acs.whatsapp.com/graphql';
export const OHAI_DEFAULT_PROXY_URL = 'https://meta-ohttp-relay-prod.fastly-edge.com/';
export const OHAI_USER_AGENT = 'WhatsApp/Web';
const APP_ID = '167028690535322';
const APP_ID_BUSINESS = '656096963291760';
const OHAI_NEW_VIP_HEADER = 'x-ohttp-new-vip';
const HTTP_UNAUTHORIZED = 401;
function readField(value, key) {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? value[key]
        : undefined;
}
export class WaMusicTransport {
    constructor(options) {
        this.options = options;
        this.httpFetch = options.httpFetch ?? fetch;
        this.proxyUrl = new URL(options.ohaiProxyUrl ?? OHAI_DEFAULT_PROXY_URL);
        if (this.proxyUrl.href !== OHAI_DEFAULT_PROXY_URL) {
            throw new Error(`invalid OHAI proxy url: ${this.proxyUrl.href}`);
        }
    }
    async request(request) {
        try {
            let response = await this.send(request);
            if (response.status === HTTP_UNAUTHORIZED) {
                this.options.acs.invalidate(request.project);
                response = await this.send(request);
            }
            return await this.parse(response);
        }
        catch {
            return { ok: false, error: { type: 'network' } };
        }
    }
    async buildForm(request) {
        const form = new FormData();
        form.append('app_id', this.options.isBusiness ? APP_ID_BUSINESS : APP_ID);
        form.append('doc_id', request.docId);
        form.append('variables', JSON.stringify(request.variables));
        form.append('acs_token', await this.options.acs.getCredential(request.project));
        form.append('acs_project', request.project);
        return form;
    }
    async send(request) {
        const form = await this.buildForm(request);
        return request.viaOhai
            ? this.sendViaOhai(request, form)
            : this.httpFetch(MUSIC_GRAPHQL_URL, { method: 'POST', body: form });
    }
    async sendViaOhai(request, form) {
        const headers = new Headers({
            'X-FB-Friendly-Name': request.docId,
            'x-acs-project-name': request.project
        });
        const inner = new Request(MUSIC_GRAPHQL_URL, { method: 'POST', body: form, headers });
        const body = new Uint8Array(await inner.arrayBuffer());
        const pairs = new Map(inner.headers);
        if (!pairs.has('Host'))
            pairs.set('Host', new URL(MUSIC_GRAPHQL_URL).host);
        const newVip = this.options.ohaiNewVipHeader ?? true;
        if (newVip) {
            for (const key of [...pairs.keys()]) {
                if (key.toLowerCase() === 'user-agent')
                    pairs.delete(key);
            }
            pairs.set('User-Agent', OHAI_USER_AGENT);
        }
        const bhttp = encodeBhttpRequest({
            method: 'POST',
            url: MUSIC_GRAPHQL_URL,
            headers: [...pairs.entries()],
            body
        });
        const config = await this.options.getOhaiKeyConfig();
        const { encapsulatedRequest, context, enc } = await encapsulateRequest(config, bhttp);
        const relayHeaders = { 'Content-Type': 'message/ohttp-req' };
        if (newVip)
            relayHeaders[OHAI_NEW_VIP_HEADER] = '1';
        const relay = await this.httpFetch(this.proxyUrl.href, {
            method: 'POST',
            headers: relayHeaders,
            body: encapsulatedRequest
        });
        if (!relay.ok)
            return relay;
        const inside = decapsulateResponse(config, context, enc, new Uint8Array(await relay.arrayBuffer()));
        return {
            status: inside.status,
            ok: inside.status >= 200 && inside.status < 300,
            text: () => Promise.resolve(new TextDecoder().decode(inside.body))
        };
    }
    async parse(response) {
        if (!response.ok)
            return { ok: false, error: { type: 'http', status: response.status } };
        let payload;
        try {
            payload = JSON.parse(await response.text());
        }
        catch {
            return { ok: false, error: { type: 'invalid_response' } };
        }
        const rawErrors = readField(payload, 'errors');
        const errors = (Array.isArray(rawErrors) ? rawErrors : []).map((entry) => {
            const code = readField(entry, 'code');
            return { code: typeof code === 'number' ? code : null };
        });
        const data = readField(payload, 'data');
        if (data === null || typeof data !== 'object' || Array.isArray(data)) {
            return {
                ok: false,
                error: errors.length > 0
                    ? { type: 'graphql', code: errors[0].code }
                    : { type: 'invalid_response' }
            };
        }
        return { ok: true, data: data, errors };
    }
}
export { readField as readGraphQLField };
