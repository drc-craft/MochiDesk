import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export class Mochi {
  #url;
  #auth;

  constructor(discovery = join(homedir(), '.mochidesk', 'bridge.json')) {
    const { version, port, token } = JSON.parse(readFileSync(discovery, 'utf8'));
    if (version !== 1 || !Number.isInteger(port) || port < 1 || port > 65535)
      throw new Error('Unsupported bridge');
    this.#url = 'http://127.0.0.1:' + port + '/v1/';
    this.#auth = 'Bearer ' + token;
  }

  async #open(path, data, signal) {
    const response = await fetch(this.#url + path, {
      method: data === undefined ? 'GET' : 'POST',
      redirect: 'error', signal,
      headers: { Authorization: this.#auth, 'Content-Type': 'application/json' },
      body: JSON.stringify(data),
    });
    if (!response.ok) {
      await response.body?.cancel();
      throw Object.assign(new Error('MochiBridge HTTP ' + response.status), { status: response.status });
    }
    return response;
  }

  async request(path, data) {
    return (await this.#open(path, data, AbortSignal.timeout(5000))).json();
  }
  state() { return this.request('state'); }
  async actors() { return (await this.state()).actors; }
  act(action) { return this.request('act', action); }
  move(actor, x, y, lease_id) { return this.request('move', { actor, x, y, lease_id }); }

  async *events(signal) {
    const response = await this.#open('events', undefined, signal);
    let pending = '';
    for await (const part of response.body.pipeThrough(new TextDecoderStream())) {
      const lines = (pending + part).split('\n');
      pending = lines.pop();
      for (const line of lines)
        if (line.startsWith('data:')) yield JSON.parse(line.slice(5));
    }
  }

  async lease(actors, run, ttl_ms = 15000) {
    const payload = { actors: [...actors], ttl_ms };
    const { lease_id } = await this.request('lease', payload);
    payload.lease_id = lease_id;
    const controller = new AbortController();
    let timer, inFlight, closing = false;
    const schedule = () => {
      if (!closing) timer = setTimeout(() => {
        inFlight = this.request('lease', payload).then(schedule, err => controller.abort(err));
      }, ttl_ms / 3);
    };
    schedule();
    try {
      const result = await run(lease_id, controller.signal);
      controller.signal.throwIfAborted();
      return result;
    } finally {
      closing = true;
      clearTimeout(timer);
      await inFlight;
      await this.request('lease', { ...payload, release: true }).catch(() => {});
    }
  }
}
