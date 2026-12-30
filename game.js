'use strict';
const get = id => document.getElementById(id);
const by = (tag, text, style) => {
  const el = document.createElement(tag);
  if (text !== undefined) el.textContent = text;
  if (style) el.className = style;
  return el;
};
let view = null;
let activeCode = '';
let online = false;
let mode = 'create';
let feedStamp = '';
let replyTo = null;
let lastStage = null;
const urlCode = sanitizeCode(new URL(location.href).searchParams.get('room'));
const roomLink = new PartyLink(render, linkStatus);

function announce(message) {
  const box = get('notice');
  box.hidden = !message;
  box.textContent = message ?? '';
}

function selectEntry(kind) {
  mode = kind;
  const joining = kind === 'join';
  get('make-tab').setAttribute('aria-pressed', !joining);
  get('join-tab').setAttribute('aria-pressed', joining);
  get('code').hidden = get('code-label').hidden = !joining;
  get('code').required = joining;
  get('connect').firstChild.textContent = joining ? '방 참가 ' : '방 만들기 ';
  get('entry-heading').textContent = joining && urlCode ? '초대받은 방에 들어가기' : '친구와 함께하기';
  get('entry-help').textContent = joining ? '친구가 보낸 링크나 초대 코드로 입장' : '2~8명 · 링크로 초대';
}

function nickname() {
  try { return localStorage.getItem('word-party-nickname') ?? ''; }
  catch { return ''; }
}

function remember(name) {
  try { localStorage.setItem('word-party-nickname', name); } catch {}
}

get('name').value = nickname();
get('code').value = urlCode;
selectEntry(urlCode ? 'join' : 'create');
get('make-tab').addEventListener('click', () => selectEntry('create'));
get('join-tab').addEventListener('click', () => selectEntry('join'));
get('code').addEventListener('input', event => { event.target.value = sanitizeCode(event.target.value); });
get('entry-form').addEventListener('submit', event => {
  event.preventDefault();
  if (!window.Peer || typeof RTCPeerConnection !== 'function') {
    announce('이 브라우저에서 실시간 연결을 사용할 수 없어요. Chrome, Edge 또는 Safari에서 열어 주세요.');
    return;
  }
  const name = clean(get('name').value, 14);
  if (!name) { announce('닉네임을 입력해 주세요.'); get('name').focus(); return; }
  remember(name);
  if (mode === 'join') {
    const code = sanitizeCode(get('code').value);
    if (code.length !== 8) { announce('8자리 초대 코드를 입력해 주세요.'); return; }
    roomLink.join(code, name);
  } else roomLink.create(name);
});

function linkStatus(state, message) {
  if (state === 'notice') { announce(message); return; }
  online = state === 'online';
  get('connect').disabled = state === 'pending' || state === 'reconnecting';
  if (state === 'error') leave(false);
  announce(message);
  if (view) controls();
}

function leave(close = true) {
  if (close) roomLink.stop();
  view = null;
  online = false;
  lastStage = null;
  feedStamp = '';
  replyTo = null;
  get('reply-input').value = '';
  get('entry').hidden = false;
  get('game').hidden = true;
  get('connect').disabled = false;
  get('invite').hidden = true;
  get('copy').textContent = '초대 링크 복사';
  get('feed').replaceChildren();
  announce('');
}

function invitation(code) {
  const url = new URL(location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('room', code);
  return url.href;
}
get('copy').addEventListener('click', async () => {
  const input = get('invite');
  try {
    await navigator.clipboard.writeText(input.value);
    get('copy').textContent = '링크 복사 완료';
    setTimeout(() => { get('copy').textContent = '초대 링크 복사'; }, 1900);
  } catch {
    input.hidden = false;
    input.select();
    announce('선택된 초대 링크를 복사해 보내 주세요.');
  }
});

const confirmBox = get('confirm');
let confirmAction;
function confirm(title, desc, action) {
  if (confirmBox.open) return;
  get('confirm-title').textContent = title;
  get('confirm-text').textContent = desc;
  confirmAction = action;
  confirmBox.returnValue = 'cancel';
  confirmBox.showModal();
}
confirmBox.addEventListener('close', () => {
  const action = confirmAction;
  confirmAction = null;
  if (confirmBox.returnValue === 'yes') action?.();
});
get('leave').addEventListener('click', () => {
  const host = view?.host === view?.you;
  confirm('방에서 나갈까요?', host ? '방장이 나가면 친구들의 연결도 종료돼요.' : '다시 들어오려면 초대 링크를 열어 주세요.', () => leave());
});

function action(type, more = {}) {
  if (online) roomLink.send({ type, ...more });
}
get('mode-picks').addEventListener('click', event => {
  const button = event.target.closest('[data-mode]');
  if (button) action('setup', { mode: button.dataset.mode });
});
for (const label of ['전체', ...Object.keys(categories)]) get('category').append(by('option', label));
get('category').addEventListener('change', event => action('setup', { category: event.target.value }));
get('start').addEventListener('click', () => action('start'));
get('pass').addEventListener('click', () => action('pass'));
get('again').addEventListener('click', () => action('reset'));
get('cancel-writing').addEventListener('click', () => action('reset'));
get('finish').addEventListener('click', () => confirm('이번 판을 끝낼까요?', '아직 맞히지 못한 제시어도 모두 공개돼요.', () => action('finish')));

for (const type of ['word', 'question', 'guess']) {
  get(type + '-form').addEventListener('submit', event => {
    event.preventDefault();
    const input = get(type);
    const text = clean(input.value, input.maxLength);
    if (!text || (type !== 'question' && !normalize(text))) {
      announce(type === 'question' ? '질문을 입력해 주세요.' : '제시어에 글자나 숫자를 넣어 주세요.');
      return;
    }
    if (!online) return;
    action(type, { text });
    input.value = '';
  });
}

get('reply-form').addEventListener('submit', event => {
  event.preventDefault();
  const input = get('reply-input');
  const text = clean(input.value, input.maxLength);
  if (!text) { announce('답변을 입력해 주세요.'); return; }
  if (!online || replyTo === null) return;
  action('reply', { id: replyTo, text });
  input.value = '';
});

function render(next, code) {
  view = next;
  const { stage, round, players, you, host } = view;
  const player = id => players.find(p => p.id === id);
  const isHost = you === host;
  const stageChanged = stage !== lastStage;
  if (lastStage === 'writing' && stage === 'lobby') announce(view.feed.at(-1)?.text);
  if (stageChanged) {
    lastStage = stage;
    for (const key of ['word', 'question', 'guess']) get(key).value = '';
  }
  get('entry').hidden = true;
  get('game').hidden = false;
  if (activeCode !== code) {
    activeCode = code;
    get('room-code').textContent = code;
    get('invite').value = invitation(code);
  }
  get('phase').textContent = stage === 'lobby' ? '대기실' : round + '번째 판';
  get('room-title').textContent = { lobby: '친구를 초대하세요', writing: '제시어를 적어 주세요', play: '내 제시어 맞히기', results: '제시어 공개' }[stage];
  get('total').textContent = players.filter(p => p.online).length + ' / 8명';
  get('grid').replaceChildren(...players.map(p => {
    const css = 'player' + (p.id === you ? ' is-me' : '') + (p.id === view.turn ? ' is-turn' : '');
    const card = by('article', undefined, css);
    const name = p.name + (p.id === you ? ' (나)' : '');
    let word = p.id === host ? '방장' : '참가';
    if (stage === 'writing') word = p.ready ? '제출 완료' : '작성 중';
    if (stage === 'play' || stage === 'results') word = p.word ?? (p.id === you ? '???' : '—');
    const rank = view.solved.indexOf(p.id);
    const meta = !p.online ? '연결 끊김' : p.id === view.turn ? '현재 차례' : rank >= 0 ? (rank + 1) + '번째 정답' : '';
    card.append(by('p', name, 'player-name'), by('strong', word), by('p', meta, 'player-meta'));
    return card;
  }));
  get('setup').hidden = stage !== 'lobby';
  get('host-settings').hidden = !isHost;
  get('guest-settings').hidden = isHost;
  get('guest-settings').textContent = (view.mode === 'random' ? '랜덤 제시어 · ' + view.category : '친구가 정하기') + '. 방장이 시작하면 게임이 열려요.';
  for (const button of get('mode-picks').children) button.setAttribute('aria-pressed', button.dataset.mode === view.mode);
  get('category').hidden = get('category-label').hidden = view.mode !== 'random';
  get('category').value = view.category;

  get('writing').hidden = stage !== 'writing';
  get('writing-title').textContent = view.submitted ? '제시어를 제출했어요' : view.target ? view.target + ' 님의 제시어' : '제시어 정하기';
  get('word-form').hidden = view.submitted || !view.target;
  get('writing-note').textContent = view.submitted ? '모두 제출하면 게임이 시작돼요.' : '이 제시어는 맞힐 친구에게만 가려져요.';
  get('cancel-writing').hidden = !isHost;
  get('turn-actions').hidden = stage !== 'play';
  const myTurn = view.turn === you;
  get('turn-title').textContent = myTurn ? '내 차례!' : view.turn ? player(view.turn).name + ' 님 차례' : '친구의 재접속을 기다리는 중';
  get('turn-note').textContent = myTurn ? '질문을 하거나 정답을 제출하세요. 오답이면 다음 사람 차례예요.' : '다른 사람의 질문에는 채팅으로 답할 수 있어요.';
  get('my-turn').hidden = !myTurn;
  get('pass').hidden = !myTurn && !isHost;
  get('finish').hidden = !isHost;

  get('results').hidden = stage !== 'results';
  const first = player(view.solved[0]);
  get('result-text').textContent = first ? '가장 먼저 맞힌 사람은 ' + first.name + ' 님이에요!' : '이번 판에서 맞힌 사람이 없어요.';
  get('again').hidden = !isHost;
  get('chat').hidden = stage !== 'play' && stage !== 'results';
  renderFeed(player, stageChanged);
  controls();
}

function renderFeed(player, stageChanged) {
  const stamp = JSON.stringify(view.feed);
  if (stamp !== feedStamp || stageChanged) {
    const feed = get('feed');
    const keep = stageChanged || feed.scrollHeight - feed.scrollTop - feed.clientHeight < 55;
    feedStamp = stamp;
    const content = view.feed.map(item => {
      const article = by('article', undefined, item.kind);
      const label = { question: '질문', correct: '정답!', wrong: '오답' }[item.kind];
      if (label) article.append(by('strong', item.name), by('span', label));
      article.append(by('p', item.text));
      const responses = item.responses ?? Object.entries(item.replies ?? {}).map(([id, reply]) => ({
        name: player(id)?.name ?? '친구', text: answers[reply],
      }));
      for (const response of responses) {
        const row = by('p', undefined, 'chat-response');
        row.append(by('strong', response.name), document.createTextNode(response.text));
        article.append(row);
      }
      return article;
    });
    feed.replaceChildren(...(content.length ? content : [by('p', '아직 질문이 없어요.', 'small')]));
    if (keep) feed.scrollTop = feed.scrollHeight;
  }

  const asker = player(view.turn);
  const latest = view.stage === 'play' && asker && view.you !== asker.id
    ? view.feed.find(item => item.id === view.activeQuestion) : null;
  get('replies').hidden = !latest;
  const question = latest?.id ?? null;
  if (question !== replyTo) get('reply-input').value = '';
  replyTo = question;
  if (latest) get('reply-label').textContent = asker.name + ' 님의 질문에 답하기';
}

function controls() {
  const isHost = view.you === view.host;
  for (const button of get('mode-picks').children) button.disabled = !online;
  get('category').disabled = !online;
  get('start').disabled = !online || view.players.length < 2;
  get('word').disabled = !online;
  get('word-form').querySelector('button').disabled = !online;
  get('my-turn').disabled = !online;
  get('pass').disabled = !online || !view.turn;
  get('finish').disabled = get('again').disabled = get('cancel-writing').disabled = !online || !isHost;
  get('reply-input').disabled = get('send-reply').disabled = !online || replyTo === null;
}
