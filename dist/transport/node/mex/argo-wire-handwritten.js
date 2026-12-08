"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.WA_MEX_ARGO_HANDWRITTEN_WIRE_TYPES = void 0;
/**
 * Argo wire types written by hand from captured `format="argo"` responses, for
 * operations the Android wire type store does not cover for the web document.
 * `argo-wire-types.ts` is generated and must not be edited, so these live here;
 * `resolveMexArgoWireType` consults the generated table first.
 */
const field = (name, of, omittable = false) => ({
    name,
    of,
    omittable
});
const nullable = (of) => ({ type: 'NULLABLE', of });
const block = (of, key) => ({
    type: 'BLOCK',
    of,
    key,
    dedupe: true
});
const string = (key = 'String') => block({ type: 'STRING' }, key);
/**
 * `Usync` (document `WAWebMexUsyncQuery`) as issued by `getCountryCodes`:
 * `include_country_code: true`, `include_username: false`, `include_orgs: false`.
 * Captured from a non-web (android) session; `jid` is the binary `XWA2UserID`
 * scalar (decode with `decodeBinaryJid`). `orgs_info` / `username_info` are
 * only ever absent with those flags, so their shape is left empty on purpose:
 * a response that includes them will fail to decode instead of mis-decoding.
 * The trailing nullable `id` was always null in the capture.
 */
const USYNC_WIRE = {
    type: 'RECORD',
    fields: [
        field('data', nullable({
            type: 'RECORD',
            fields: [
                field('xwa2_fetch_wa_users', {
                    type: 'ARRAY',
                    of: {
                        type: 'RECORD',
                        fields: [
                            field('__typename', string()),
                            field('jid', block({ type: 'BYTES' }, 'XWA2UserID')),
                            field('country_code', nullable(string()), true),
                            field('orgs_info', nullable({ type: 'RECORD', fields: [] }), true),
                            field('username_info', nullable({ type: 'RECORD', fields: [] }), true),
                            field('id', nullable(string()), true)
                        ]
                    }
                })
            ]
        })),
        field('errors', { type: 'ARRAY', of: { type: 'ERROR' } }, true),
        field('extensions', { type: 'EXTENSIONS' }, true)
    ]
};
exports.WA_MEX_ARGO_HANDWRITTEN_WIRE_TYPES = Object.freeze({
    Usync: USYNC_WIRE
});
