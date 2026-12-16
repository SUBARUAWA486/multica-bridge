import { isDeepStrictEqual } from 'node:util';
import { checkIssueDescription } from './description.mjs';
import { readJson } from './storage.mjs';
import http from 'node:http';
import https from 'node:https';
import { ClientGate, ClientClosedError } from './client-gate.mjs';
import { publicText, outboundBody } from './privacy.mjs';

const categories = {
  401: 'authentication', 403: 'permission', 404: 'not_found', 409: 'conflict',
  422: 'validation', 429: 'rate_limit'
};
export class APIError extends Error {
  constructor(method, endpoint, status, detail = '') {
    super(`${method} ${endpoint}: HTTP ${status}${detail ? ': ' + detail : ''}`);
    this.status = status;
    this.category = categories[status] ?? (status >= 500 ? 'server' : 'http');
    this.retryable = status === 429 || status >= 500;
  }
}
export class API {
  constructor(config, options = {}) { this.config = config; this.gate = options.gate ?? new ClientGate(config); }
  async request(method, endpoint, body, options = {}) {
    let clientSignal, dispatched = false;
    try {
      clientSignal = await this.gate.signal();
      // Resolve refreshed credentials per request; never persist or return them.
      const { token } = readJson(this.config.profilePath);
      if (!token) throw new Error('The configured Multica profile is not authenticated.');
      const privacy = { ...this.config, knownSecrets: [token] };
      const url = new URL(this.config.serverUrl.replace(/\/$/, '') + endpoint);
      const filtered = outboundBody(body, privacy);
      // Compare against the actual outbound filter, including the current login token.
      if (options.requireUnchanged && !isDeepStrictEqual(body, filtered)) {
        throw Object.assign(new Error('Privacy filtering would change the request. No data sent.'),
          { code: 'CONTENT_FILTERED', retryable: false });
      }
      checkIssueDescription(method.toUpperCase(), endpoint.split(/[?#]/, 1)[0], filtered);
      const payload = filtered === undefined ? undefined : JSON.stringify(filtered);
      return await new Promise((resolve, reject) => {
        options.beforeSend?.();
        if (clientSignal.aborted) throw new ClientClosedError();
        options.onDispatch?.();
        // No persistent HTTP pool remains connected after the desktop client exits.
        const transport = url.protocol === 'https:' ? https : http;
        const req = transport.request(url, { method, agent: false,
          signal: AbortSignal.any([clientSignal, AbortSignal.timeout(10000)]),
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'X-Workspace-ID': this.config.workspaceId,
            ...(payload === undefined ? {} : { 'Content-Length': Buffer.byteLength(payload) }) } }, res => {
          const chunks = [];
          res.on('data', chunk => chunks.push(chunk)); res.on('error', reject);
          res.on('end', () => {
            const text = Buffer.concat(chunks).toString('utf8');
            if (res.statusCode < 200 || res.statusCode >= 300) {
              let detail = '';
              try { const error = JSON.parse(text); detail = [error.code, typeof error.error === 'string' ? error.error : undefined].filter(Boolean).join(': '); } catch {}
              return reject(new APIError(method, endpoint, res.statusCode, publicText(detail, privacy).slice(0, 1200)));
            }
            try { resolve(text ? JSON.parse(text) : null); } catch (e) { reject(e); }
          });
        });
        req.on('error', reject); dispatched = true; req.end(payload);
      });
    } catch (error) {
      const e = clientSignal?.aborted ? new ClientClosedError() : error;
      // A received HTTP error does not establish whether a write committed.
      e.requestDelivery = e instanceof APIError ? 'responded' : dispatched ? 'unknown' : 'not_sent';
      throw e;
    }
  }
}
export function list(value, key) { return Array.isArray(value) ? value : value?.[key] ?? []; }
