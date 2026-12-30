'use strict';
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const sanitizeCode = (text) => String(text ?? '').toUpperCase().replace(/[^A-Z2-9]/g, '').slice(0, 8);
const peerName = (code) => 'kim-word-party-' + code;
const newCode = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => alphabet[byte % alphabet.length]).join('');
const identify = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join('');

function guestKey(code) {
  const key = 'word-party-session-' + code;
  try {
    const id = sessionStorage.getItem(key) || identify();
    sessionStorage.setItem(key, id);
    return id;
  } catch {
    return identify();
  }
}

class PartyLink {
  constructor(update, status) {
    this.update = update;
    this.status = status;
    this.epoch = 0;
    this.links = new Map();
  }

  stop() {
    this.epoch++;
    clearTimeout(this.timeout);
    clearTimeout(this.recovery);
    this.server?.destroy();
    this.server = null;
    this.channel = null;
    this.room = null;
    this.links.clear();
  }

  create(name, attempt = 0) {
    this.stop();
    const epoch = this.epoch;
    this.code = newCode();
    const id = identify();
    this.status('pending', '방을 만들고 있어요…');
    const server = this.server = new Peer(peerName(this.code), { debug: 0 });
    this.timeout = setTimeout(() => this.fail('방을 만들지 못했어요. 인터넷 연결을 확인해 주세요.'), 13000);
    server.on('open', () => {
      if (epoch !== this.epoch) return;
      clearTimeout(this.timeout);
      this.room = new Room(id, name);
      this.status('online');
      this.publish();
    });
    server.on('connection', conn => this.accept(conn, epoch));
    server.on('disconnected', () => this.reconnectSignal(server, epoch));
    server.on('error', error => {
      if (epoch !== this.epoch) return;
      if (error.type === 'unavailable-id' && attempt < 2) this.create(name, attempt + 1);
      else if (!this.room) this.fail('연결 서비스에 접속하지 못했어요. 잠시 뒤 다시 시도해 주세요.');
      else if (server.disconnected) this.reconnectSignal(server, epoch);
    });
  }

  reconnectSignal(server, epoch) {
    if (this.epoch !== epoch || server.destroyed) return;
    clearTimeout(this.recovery);
    this.recovery = setTimeout(() => {
      if (this.epoch === epoch && !server.destroyed && server.disconnected) server.reconnect();
    }, 1600);
  }

  accept(conn, epoch) {
    if (epoch !== this.epoch) { conn.close(); return; }
    let id = null;
    let last = 0;
    const helloTimeout = setTimeout(() => { if (!id) conn.close(); }, 9000);
    conn.on('data', packet => {
      if (this.epoch !== epoch || !this.room || !packet || typeof packet !== 'object') return;
      if (!id) {
        if (packet.kind !== 'hello' || typeof packet.id !== 'string' || !/^[0-9a-f]{32}$/.test(packet.id) || packet.id === this.room.host) { conn.close(); return; }
        const message = this.room.join(packet.id, packet.name);
        if (message) { conn.send({ kind: 'rejected', message }); return; }
        clearTimeout(helloTimeout);
        id = packet.id;
        const former = this.links.get(id);
        this.links.set(id, conn);
        if (former && former !== conn) former.close();
        this.publish();
        return;
      }
      if (this.links.get(id) !== conn || packet.kind !== 'action') return;
      // Replies are bounded per question and can be sent close together.
      if (packet.action?.type !== 'reply') {
        if (Date.now() - last < 45) return;
        last = Date.now();
      }
      const message = this.room.apply(id, packet.action);
      if (message) conn.send({ kind: 'error', message });
      else this.publish();
    });
    conn.on('close', () => {
      clearTimeout(helloTimeout);
      if (epoch !== this.epoch || !id || this.links.get(id) !== conn) return;
      this.links.delete(id);
      this.room.leave(id);
      this.publish();
    });
    conn.on('error', () => { if (conn.open) conn.close(); });
  }

  join(code, name, id = guestKey(code), attempt = 0) {
    this.stop();
    this.code = code;
    const epoch = this.epoch;
    const server = this.server = new Peer({ debug: 0 });
    let entered = false;
    this.status(attempt ? 'reconnecting' : 'pending', attempt ? '방에 다시 연결 중이에요…' : '방에 들어가고 있어요…');
    const retry = () => {
      if (epoch !== this.epoch) return;
      if ((entered && attempt === 0) || (attempt > 0 && attempt < 3)) {
        this.stop();
        this.status('reconnecting', '연결이 끊겨 다시 연결하고 있어요…');
        this.recovery = setTimeout(() => this.join(code, name, id, attempt + 1), 900);
      } else this.fail('방에 연결하지 못했어요. 방장이 페이지를 열어 두었는지 확인하고 다시 시도해 주세요.');
    };
    this.timeout = setTimeout(retry, 13000);
    server.on('open', () => {
      if (epoch !== this.epoch) return;
      const channel = this.channel = server.connect(peerName(code), { reliable: true });
      channel.on('open', () => channel.send({ kind: 'hello', id, name }));
      channel.on('data', packet => {
        if (epoch !== this.epoch || !packet || typeof packet !== 'object') return;
        if (packet.kind === 'rejected') { this.fail(packet.message); return; }
        if (packet.kind === 'error') { this.status('notice', packet.message); return; }
        if (packet.kind !== 'view' || packet.data?.you !== id) return;
        entered = true;
        attempt = 0;
        clearTimeout(this.timeout);
        this.status('online');
        this.update(packet.data, code);
      });
      channel.on('close', retry);
      channel.on('error', retry);
    });
    server.on('disconnected', () => this.reconnectSignal(server, epoch));
    server.on('error', error => {
      if (this.epoch !== epoch) return;
      if (!entered || error.type === 'peer-unavailable') retry();
      else if (server.disconnected) this.reconnectSignal(server, epoch);
    });
  }

  publish() {
    const room = this.room;
    for (const [id, conn] of this.links) {
      if (conn.open) conn.send({ kind: 'view', data: room.view(id) });
    }
    this.update(room.view(room.host), this.code);
  }

  send(action) {
    if (this.room) {
      const message = this.room.apply(this.room.host, action);
      if (message) this.status('notice', message);
      else this.publish();
    } else if (this.channel?.open) {
      this.channel.send({ kind: 'action', action });
    }
  }

  fail(message) {
    this.stop();
    this.status('error', message);
  }
}
