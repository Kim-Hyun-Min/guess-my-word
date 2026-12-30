'use strict';
const categories = {
  '음식': '김치찌개 떡볶이 삼겹살 김밥 비빔밥 라면 볶음밥 잡채 순대 갈비탕 만두 붕어빵 계란말이 마라탕 치킨 햄버거 피자 초밥 카레 냉면 오므라이스 짜장면 짬뽕 파스타 팥빙수 돈가스 제육볶음 참치회 닭갈비 삼계탕'.split(' '),
  '동물': '판다 고양이 강아지 기린 코끼리 사자 호랑이 토끼 악어 하마 돌고래 상어 문어 고래 캥거루 코알라 타조 앵무새 독수리 까치 거북이 고슴도치 다람쥐 수달 북극곰 기러기 코뿔소 오리 나무늘보 펭귄'.split(' '),
  '직업': '의사 소방관 경찰관 배우 변호사 운동선수 선생님 스튜어디스 요리사 화가 가수 약사 기자 마술사 수의사 작가 미용사 사진작가 개발자 농부 어부 기관사 버스기사 건축가 파일럿 플로리스트 제빵사 사서 탐정 아나운서'.split(' '),
  '물건': '우산 안경 텀블러 볼펜 수정테이프 연필깎이 선풍기 청소기 칫솔 이어폰 책가방 슬리퍼 전자레인지 프라이팬 손전등 자전거 거울 리모컨 가위 운동화 키보드 계산기 전기밥솥 냉장고 선글라스 빨래집게 손목시계 소화기 공책 스티커'.split(' '),
  '스포츠': '축구 농구 야구 배구 배드민턴 테니스 탁구 수영 달리기 씨름 역도 양궁 펜싱 스노보드 컬링 볼링 골프 태권도 유도 복싱 스케이트보드 자전거경기 체조 럭비 하키 카누 승마 클라이밍 핸드볼 다이빙'.split(' '),
  '장소': '놀이공원 동물원 편의점 도서관 영화관 공항 기차역 찜질방 노래방 캠핑장 해수욕장 수영장 정류장 경찰서 소방서 박물관 미술관 우체국 병원 방앗간 빵집 한강 식물원 운동장 축구장 목욕탕 책방 놀이방 전통시장 문구점'.split(' '),
  '유명 인물': '세종대왕 이순신 신사임당 장영실 김구 유관순 안중근 박지원 윤동주 김연아 손흥민 박지성 박세리 이상화 류현진 유재석 강호동 박명수 아이유 김종국 백종원 봉준호 마동석 나폴레옹 아인슈타인 에디슨 뉴턴 셰익스피어 모차르트 피카소'.split(' '),
};
const clean = (value, max) => typeof value === 'string' ? value.replace(/[\s\p{Cc}]+/gu, ' ').trim().slice(0, max) : '';
const normalize = (value) => value.normalize('NFKC').toLocaleLowerCase('ko').replace(/[^\p{L}\p{N}]/gu, '');
function randomIndex(max) {
  return Math.floor(crypto.getRandomValues(new Uint32Array(1))[0] / 4294967296 * max);
}
const answers = { yes: '예', no: '아니오', unsure: '모르겠어요' };
const limit = 8;

class Room {
  constructor(host, name) {
    this.host = host;
    this.people = new Map([[host, { name, online: true }]]);
    this.stage = 'lobby';
    this.mode = 'custom';
    this.category = '전체';
    this.round = 0;
    this.order = [];
    this.words = new Map();
    this.solved = [];
    this.turn = null;
    this.activeQuestion = null;
    this.feed = [];
    this.serial = 0;
    this.used = new Map();
  }

  join(id, raw) {
    const name = clean(raw, 14);
    if (!normalize(name)) return '닉네임에 글자나 숫자를 넣어 주세요.';
    const existing = this.people.get(id);
    if (existing) {
      existing.online = true;
      if (this.stage === 'play' && !this.turn && !this.solved.includes(id)) this.turn = id;
      return '';
    }
    if (this.stage !== 'lobby') return '게임 진행 중이에요. 대기실이 다시 열리면 들어올 수 있어요.';
    if (this.people.size >= limit) return '방이 꽉 찼어요. 최대 8명까지 들어올 수 있어요.';
    if ([...this.people.values()].some(p => normalize(p.name) === normalize(name))) return '이미 쓰는 닉네임이에요. 다른 이름으로 들어와 주세요.';
    this.people.set(id, { name, online: true });
    return '';
  }

  leave(id) {
    const player = this.people.get(id);
    if (!player || id === this.host) return;
    if (this.stage === 'lobby') this.people.delete(id);
    else player.online = false;
    if (this.stage === 'writing') {
      this.reset();
      this.post('notice', player.name + ' 님이 나가 제시어 입력을 취소했어요.');
    }
    if (this.stage === 'play' && id === this.turn) this.advance(id);
  }

  target(id) {
    const index = this.order.indexOf(id);
    return index < 0 ? null : this.order[(index + 1) % this.order.length];
  }

  reset() {
    for (const [id, player] of this.people) if (!player.online) this.people.delete(id);
    this.stage = 'lobby';
    this.order = [];
    this.turn = null;
    this.activeQuestion = null;
    this.words.clear();
    this.solved = [];
    this.feed = [];
  }

  post(kind, text, who = null) {
    const item = { id: ++this.serial, kind, text, name: this.people.get(who)?.name ?? '' };
    if (kind === 'question') {
      item.replies = {};
      item.responses = [];
    }
    this.feed.push(item);
    if (this.feed.length > 45) this.feed.shift();
    return item;
  }

  start() {
    if (this.people.size < 2) return '최소 2명이 있어야 시작할 수 있어요.';
    this.order = [...this.people.keys()];
    this.round++;
    this.feed = [];
    this.solved = [];
    this.words.clear();
    if (this.mode === 'custom') {
      this.stage = 'writing';
    } else {
      const options = this.category === '전체' ? Object.values(categories).flat() : categories[this.category];
      let used = this.used.get(this.category);
      if (!used || options.length - used.size < this.order.length) {
        used = new Set();
        this.used.set(this.category, used);
      }
      const pool = options.filter(word => !used.has(word));
      for (const id of this.order) {
        const [word] = pool.splice(randomIndex(pool.length), 1);
        this.words.set(id, word);
        used.add(word);
      }
      this.begin();
    }
    return '';
  }

  begin() {
    this.stage = 'play';
    this.turn = this.order[(this.round - 1) % this.order.length];
    this.activeQuestion = null;
  }

  advance(from) {
    this.activeQuestion = null;
    const start = this.order.indexOf(from);
    for (let step = 1; step <= this.order.length; step++) {
      const id = this.order[(start + step) % this.order.length];
      if (this.people.get(id)?.online && !this.solved.includes(id)) {
        this.turn = id;
        return;
      }
    }
    if (this.order.every(id => this.solved.includes(id))) this.finish();
    else this.turn = null;
  }

  finish() {
    this.stage = 'results';
    this.turn = null;
    this.activeQuestion = null;
  }

  apply(id, action) {
    if (!this.people.get(id)?.online || !action || typeof action !== 'object') return '참가 상태를 확인해 주세요.';
    const { type } = action;
    const isHost = id === this.host;
    if (isHost && type === 'setup' && this.stage === 'lobby') {
      if (['custom', 'random'].includes(action.mode)) this.mode = action.mode;
      if (action.category === '전체' || Object.hasOwn(categories, action.category)) this.category = action.category;
      return '';
    }
    if (isHost && type === 'start' && this.stage === 'lobby') return this.start();
    if (isHost && type === 'reset' && ['writing', 'results'].includes(this.stage)) {
      this.reset();
      return '';
    }
    if (this.stage === 'writing' && type === 'word') {
      const word = clean(action.text, 24);
      if (!normalize(word)) return '제시어에 글자나 숫자를 넣어 주세요.';
      const target = this.target(id);
      if (this.words.has(target)) return '이미 제출했어요.';
      this.words.set(target, word);
      if (this.words.size === this.order.length) this.begin();
      return '';
    }
    if (this.stage !== 'play') return '지금은 실행할 수 없는 동작이에요.';
    if (isHost && type === 'finish') {
      this.finish();
      return '';
    }
    if (type === 'reply') {
      const item = this.feed.find(row => row.id === action.id && row.kind === 'question');
      const owner = this.order.find(key => this.people.get(key)?.name === item?.name);
      if (!item || item.id !== this.activeQuestion || owner === id || owner !== this.turn) return '다른 사람의 현재 질문에 답할 수 있어요.';
      const legacy = Object.hasOwn(answers, action.answer) ? action.answer : null;
      const text = clean(action.text ?? (legacy ? answers[legacy] : ''), 150);
      if (!text) return '답변을 입력해 주세요.';
      if (item.responses.length >= 24) return '이 질문의 답변이 가득 찼어요. 다음 질문을 기다려 주세요.';
      if (legacy && action.text === undefined) item.replies[id] = legacy;
      item.responses.push({ name: this.people.get(id).name, text });
      return '';
    }
    if (type === 'pass' && (isHost || id === this.turn) && this.turn) {
      this.advance(this.turn);
      return '';
    }
    if (id !== this.turn) return '아직 내 차례가 아니에요.';
    if (type === 'question') {
      const question = clean(action.text, 100);
      if (!question) return '질문을 입력해 주세요.';
      this.activeQuestion = this.post('question', question, id).id;
      return '';
    }
    if (type === 'guess') {
      const guess = clean(action.text, 30);
      if (!normalize(guess)) return '추측한 제시어를 입력해 주세요.';
      if (normalize(guess) === normalize(this.words.get(id))) {
        this.solved.push(id);
        this.post('correct', guess, id);
        this.advance(id);
      } else {
        this.post('wrong', guess, id);
        this.advance(id);
      }
      return '';
    }
    return '지금은 실행할 수 없는 동작이에요.';
  }

  view(id) {
    const rows = this.stage === 'results' ? [...new Set([...this.order, ...this.people.keys()])] : [...this.people.keys()];
    const visible = ['play', 'results'].includes(this.stage);
    const target = this.target(id);
    return {
      you: id, host: this.host, stage: this.stage, mode: this.mode, category: this.category, round: this.round,
      target: this.stage === 'writing' ? this.people.get(target)?.name : null,
      submitted: this.stage === 'writing' && this.words.has(target),
      turn: this.turn, activeQuestion: this.activeQuestion, solved: [...this.solved],
      players: rows.filter(key => this.people.has(key)).map(key => {
        const p = this.people.get(key);
        const row = { id: key, name: p.name, online: p.online, ready: this.stage === 'writing' && this.words.has(this.target(key)) };
        if (visible && (key !== id || this.stage === 'results' || this.solved.includes(id))) row.word = this.words.get(key);
        return row;
      }),
      feed: this.feed.map(item => ({ ...item, ...(item.responses ? { replies: { ...item.replies }, responses: item.responses.map(response => ({ ...response })) } : {}) })),
    };
  }
}
