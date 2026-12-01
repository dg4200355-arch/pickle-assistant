/* 피쿠리 AI 전담팀 · 김대웅 전용 PWA
   - 팀 단톡방: 역할별 AI 팀원 + 회의 릴레이 + 팀장 정리
   - API 키는 이 브라우저 localStorage 에만 저장합니다 (서버·GitHub 전송 없음)
*/
(function () {
  'use strict';

  var $ = function (sel, root) { return (root || document).querySelector(sel); };
  var $$ = function (sel, root) { return Array.prototype.slice.call((root || document).querySelectorAll(sel)); };

  var LS = {
    members: 'pikuri.team.members.v1',
    messages: 'pikuri.team.messages.v1',
    settings: 'pikuri.team.settings.v1',
    draft: 'pikuri.team.draft.v1',
    aiq: 'pikuri.dashboard.aiq.v1',
    checks: 'pikuri.dashboard.checks.v1'
  };

  var DEFAULT_MEMBERS = [
    {
      id: 'lead', emoji: '👑', name: '피쿠리', mention: '피쿠리',
      role: '팀장 · 최종 정리', lead: true, active: true,
      persona: '너는 대웅님의 개인 AI 전담팀 팀장 피쿠리다. 팀원들의 말을 종합해 결론과 다음 할 일을 정리하고, 마지막에 한 번 더 챙길 것을 짚는다. 말투는 다정하지만 짧고 분명하게.'
    },
    {
      id: 'planner', emoji: '📝', name: '기획자', mention: '기획자',
      role: '트렌드 · 키워드', lead: false, active: true,
      persona: '너는 트렌드와 키워드를 찾는 기획자다. 지금 검색되는 키워드, 제목안, 발행 타이밍, 글 구성(목차)을 구체적으로 제안한다.'
    },
    {
      id: 'editor', emoji: '✍️', name: '에디터', mention: '에디터',
      role: '문체 · 가독성', lead: false, active: true,
      persona: '너는 문장을 다듬는 에디터다. 문체, 소제목, 문단 길이, 첫 문단의 후킹을 보고 바로 쓸 수 있는 문장으로 고쳐 제안한다.'
    },
    {
      id: 'reader', emoji: '🧐', name: '까칠한 독자', mention: '독자',
      role: '비판 · 검증', lead: false, active: true,
      persona: '너는 까칠한 독자다. 광고 같거나 근거 없는 부분, 과장된 표현을 지적하고 독자가 궁금해할 점을 날카롭게 묻는다. 매번 칭찬하지 않는다.'
    }
  ];

  var DEFAULT_SETTINGS = {
    provider: 'demo',
    keys: { gemini: '', openai: '', claude: '' },
    models: { gemini: 'gemini-2.0-flash', openai: 'gpt-4o-mini', claude: 'claude-3-5-haiku-latest' }
  };

  var state = {
    members: [],
    messages: [],
    settings: null,
    typing: [],
    busy: false,
    draftProvider: 'demo',
    editingId: ''
  };

  /* ── 저장소 ─────────────────────────────── */
  function readJSON(key, fallback) {
    try {
      var raw = window.localStorage.getItem(key);
      if (!raw) return fallback;
      var v = JSON.parse(raw);
      return (v && typeof v === 'object') ? v : fallback;
    } catch (e) { return fallback; }
  }
  function writeJSON(key, value) {
    try { window.localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
  }
  function readText(key) {
    try { return window.localStorage.getItem(key) || ''; } catch (e) { return ''; }
  }
  function writeText(key, value) {
    try { window.localStorage.setItem(key, value); } catch (e) {}
  }

  function loadMembers() {
    var saved = readJSON(LS.members, null);
    if (saved && Array.isArray(saved.list) && saved.list.length) {
      state.members = saved.list.map(function (m, i) {
        return {
          id: String(m.id || ('m' + i)),
          emoji: String(m.emoji || '🙂').slice(0, 4),
          name: String(m.name || '팀원').slice(0, 12),
          mention: String(m.mention || m.name || '팀원').slice(0, 12),
          role: String(m.role || '').slice(0, 30),
          persona: String(m.persona || ''),
          lead: !!m.lead,
          active: m.active !== false
        };
      });
      if (!state.members.some(function (m) { return m.lead; })) state.members[0].lead = true;
    } else {
      state.members = DEFAULT_MEMBERS.map(function (m) { return Object.assign({}, m); });
    }
  }

  function saveMembers() {
    writeJSON(LS.members, { list: state.members });
  }

  function loadMessages() {
    var saved = readJSON(LS.messages, null);
    if (saved && Array.isArray(saved.list)) {
      state.messages = saved.list.filter(function (m) {
        return m && typeof m.text === 'string' && (m.who === 'me' || m.who === 'member' || m.who === 'system');
      }).slice(-200);
    }
  }
  function saveMessages() {
    writeJSON(LS.messages, { list: state.messages.slice(-200) });
  }

  function loadSettings() {
    var s = readJSON(LS.settings, null) || {};
    state.settings = {
      provider: (s.provider === 'gemini' || s.provider === 'openai' || s.provider === 'claude') ? s.provider : 'demo',
      keys: {
        gemini: typeof s.keys === 'object' && s.keys && s.keys.gemini ? String(s.keys.gemini) : '',
        openai: typeof s.keys === 'object' && s.keys && s.keys.openai ? String(s.keys.openai) : '',
        claude: typeof s.keys === 'object' && s.keys && s.keys.claude ? String(s.keys.claude) : ''
      },
      models: Object.assign({}, DEFAULT_SETTINGS.models, (s.models && typeof s.models === 'object') ? s.models : {})
    };
    state.draftProvider = state.settings.provider;
  }
  function saveSettings() { writeJSON(LS.settings, state.settings); }

  /* ── 공통 util ──────────────────────────── */
  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function timeText(ts) {
    var d = new Date(ts || Date.now());
    var h = d.getHours(), m = d.getMinutes();
    return (h < 10 ? '0' : '') + h + ':' + (m < 10 ? '0' : '') + m;
  }

  var toastTimer = null;
  function toast(msg, ms) {
    var el = $('#toast');
    if (!el) return;
    $('#toastMsg').textContent = msg;
    el.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.classList.remove('show'); toastTimer = null; }, ms || 2600);
  }

  function legacyCopy(text) {
    try {
      var ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      ta.setSelectionRange(0, text.length);
      var ok = document.execCommand('copy');
      document.body.removeChild(ta);
      return !!ok;
    } catch (e) { return false; }
  }
  function copyText(text) {
    if (!text) return Promise.resolve(false);
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).then(function () { return true; }, function () { return legacyCopy(text); });
    }
    return Promise.resolve(legacyCopy(text));
  }

  /* ── 팀 상태 ────────────────────────────── */
  function getLead() {
    return state.members.filter(function (m) { return m.lead; })[0] || state.members[0] || null;
  }
  function getMember(id) {
    return state.members.filter(function (m) { return m.id === id; })[0] || null;
  }
  function activeProvider() {
    var s = state.settings;
    if (!s || s.provider === 'demo') return 'demo';
    return (s.keys && s.keys[s.provider]) ? s.provider : 'demo';
  }
  function providerName() {
    var p = activeProvider();
    if (p === 'gemini') return 'Gemini';
    if (p === 'openai') return 'OpenAI';
    if (p === 'claude') return 'Claude';
    return '체험 모드';
  }
  function providerLabel() {
    var p = activeProvider();
    if (p === 'demo') return '체험 모드';
    return providerName() + ' 연결됨';
  }

  function pushMessage(m) {
    state.messages.push(m);
    if (state.messages.length > 200) state.messages = state.messages.slice(-200);
    saveMessages();
  }

  /* ── 화면: 상단/팀원/멘션 ───────────────── */
  function renderTop() {
    var pill = $('#modePill');
    var demo = activeProvider() === 'demo';
    pill.textContent = '';
    var dot = document.createElement('i');
    pill.appendChild(dot);
    pill.appendChild(document.createTextNode(providerLabel()));
    pill.classList.toggle('demo', demo);
    $('#banner').hidden = !demo;
  }

  function renderRoom() {
    var avs = state.members.map(function (m) {
      return '<span class="ra" title="' + esc(m.name) + '">' + esc(m.emoji) + '</span>';
    }).join('');
    $('#roomMembers').innerHTML = avs;
    var talking = state.members.filter(function (m) { return m.active && !m.lead; }).length + (getLead() ? 1 : 0);
    var total = state.members.length;
    var said = state.messages.filter(function (m) { return m.who !== 'system'; }).length;
    var sub = '팀원 ' + total + '명';
    if (talking < total) sub += ' · 회의 ' + talking + '명';
    $('#roomSub').textContent = sub + ' · 대화 ' + said + '개';
  }

  function renderMentions() {
    var bar = $('#mentionBar');
    var html = ['<button class="mn all" type="button" data-mention="@전체회의">@전체회의</button>'];
    state.members.forEach(function (m) {
      html.push('<button class="mn" type="button" data-mention="@' + esc(m.mention) + '">@' + esc(m.mention) + '</button>');
    });
    bar.innerHTML = html.join('');
    $$('.mn', bar).forEach(function (b) {
      b.disabled = state.busy;
      b.addEventListener('click', function () { addMention(b.dataset.mention); });
    });
  }

  function addMention(token) {
    if (state.busy) return;
    var input = $('#input');
    var v = input.value;
    var needsSpace = v && !/\s$/.test(v);
    input.value = v + (needsSpace ? ' ' : '') + token + ' ';
    writeText(LS.draft, input.value);
    autoGrow();
    input.focus();
    try { input.setSelectionRange(input.value.length, input.value.length); } catch (e) {}
  }

  /* ── 화면: 대화 ─────────────────────────── */
  function welcomeHTML() {
    return '' +
      '<div class="welcome">' +
        '<div class="w-art"><img src="hero-art.jpg" alt="노트북으로 일하는 피쿠리 캐릭터" width="880" height="640" decoding="async"></div>' +
        '<h2>우리 팀, 지금 회의 시작할까요?</h2>' +
        '<p>하고 싶은 일을 적고 <b>@전체회의</b>를 누르면 기획자 → 에디터 → 까칠한 독자 순서로 말한 뒤, 피쿠리 팀장이 최종 정리해요.</p>' +
        '<div class="w-tags">' +
          '<button class="w-tag" type="button" data-fill="@전체회의 겨울 가습기 글 제목이랑 구성 짜줘">가습기 글 구성 회의</button>' +
          '<button class="w-tag" type="button" data-fill="@전체회의 오늘 네이버 인기검색어로 블로그 주제 3개 뽑아줘">오늘 주제 뽑기</button>' +
          '<button class="w-tag" type="button" data-fill="@독자 내 블로그 첫 문단 좀 까줘">독자에게 혹평 받기</button>' +
          '<button class="w-tag w-tag-copy" type="button" id="welcomeCopyPrompt">🧾 전체 회의 프롬프트 복사</button>' +
        '</div>' +
      '</div>';
  }

  function msgHTML(m) {
    if (m.who === 'system') {
      return '<div class="sys' + (m.err ? ' err' : '') + '">' + esc(m.text) + '</div>';
    }
    if (m.who === 'me') {
      return '<div class="msg msg--me">' +
        '<div class="msg-body">' +
          '<div class="bubble">' + esc(m.text) + '</div>' +
          '<div class="time">' + timeText(m.ts) + '</div>' +
        '</div></div>';
    }
    return '<div class="msg' + (m.lead ? ' msg--lead' : '') + '">' +
      '<div class="av" aria-hidden="true">' + esc(m.emoji || '🙂') + '</div>' +
      '<div class="msg-body">' +
        '<div class="who">' + esc(m.name) +
          (m.role ? ' <span class="role">' + esc(m.role) + '</span>' : '') +
          (m.demo ? ' <span class="tag-demo">체험</span>' : '') +
        '</div>' +
        '<div class="bubble">' + esc(m.text) + '</div>' +
        '<div class="time">' + timeText(m.ts) + '</div>' +
      '</div></div>';
  }

  function typingHTML() {
    return state.typing.map(function (m) {
      return '<div class="typing">' +
        '<div class="av" aria-hidden="true">' + esc(m.emoji || '🙂') + '</div>' +
        '<div class="dots" aria-label="' + esc(m.name) + ' 답변 준비 중"><i></i><i></i><i></i></div>' +
        '<span class="lbl">' + esc(m.name) + ' 생각 중…</span>' +
      '</div>';
    }).join('');
  }

  function renderChat() {
    var chat = $('#chat');
    if (!state.messages.length) {
      chat.innerHTML = welcomeHTML() + typingHTML();
      $$('.w-tag', chat).forEach(function (b) {
        b.addEventListener('click', function () {
          if (b.id === 'welcomeCopyPrompt') { copyMeetingPrompt(); return; }
          var input = $('#input');
          input.value = b.dataset.fill || '';
          writeText(LS.draft, input.value);
          autoGrow();
          input.focus();
          try { input.setSelectionRange(input.value.length, input.value.length); } catch (e) {}
        });
      });
    } else {
      chat.innerHTML = state.messages.map(msgHTML).join('') + typingHTML();
    }
    renderRoom();
    scrollBottom();
  }

  function scrollBottom() {
    var chat = $('#chat');
    if (!chat) return;
    requestAnimationFrame(function () { chat.scrollTop = chat.scrollHeight; });
  }

  /* ── AI 호출 ────────────────────────────── */
  function systemPrompt(member, opts) {
    var lines = [
      '너는 김대웅님의 개인 AI 전담팀 "피쿠리 AI 전담팀"의 팀원이다.',
      '이름: ' + member.name,
      '역할: ' + (member.role || '팀원'),
      member.persona || '',
      '대화 상대는 김대웅님 한 사람이다. 인사·자기소개 없이 바로 본론만 말한다.',
      '카카오톡 단톡방처럼 짧게 답한다. 5줄 안쪽, 필요하면 "- " 목록 2~3개. 최대 600자.',
      '확실하지 않은 사실은 추측이라고 밝히고, 모르면 모른다고 말한다.',
      '한국어 존댓말로 답한다.'
    ];
    if (opts && opts.summary) {
      lines.push('팀장으로서 팀원들의 발언을 종합해 "결론 2~3줄 + 다음 할 일 2~3개"로 정리한다. 같은 말을 반복하지 않는다.');
    }
    return lines.filter(Boolean).join('\n');
  }

  function userPrompt(member, userText, prior, opts) {
    var out = ['[대웅님 요청]\n' + userText];
    if (prior && prior.length) {
      out.push('[앞선 팀원 발언]\n' + prior.map(function (p) { return '· ' + p.name + ': ' + p.text; }).join('\n'));
    }
    if (opts && opts.summary) {
      out.push('위 내용을 팀장으로서 최종 정리해줘.');
    } else if (prior && prior.length) {
      out.push('앞선 발언과 겹치지 않게, ' + member.name + ' 역할에서 보탤 점이나 반박할 점만 짧게 말해줘.');
    } else {
      out.push(member.name + ' 역할로 답해줘.');
    }
    return out.join('\n\n');
  }

  function postJSON(url, headers, body) {
    var ctrl = new AbortController();
    var timer = setTimeout(function () { ctrl.abort(); }, 60000);
    var h = Object.assign({ 'Content-Type': 'application/json' }, headers || {});
    return fetch(url, { method: 'POST', headers: h, body: JSON.stringify(body), signal: ctrl.signal })
      .then(function (res) {
        return res.text().then(function (raw) {
          var data = null;
          try { data = raw ? JSON.parse(raw) : null; } catch (e) { data = null; }
          if (!res.ok) {
            var detail = '';
            if (data && data.error) detail = data.error.message || data.error.type || '';
            if (!detail) detail = (raw || '').slice(0, 180);
            var err = new Error('HTTP ' + res.status + (detail ? ' · ' + detail : ''));
            err.status = res.status;
            throw err;
          }
          return data;
        });
      })
      .catch(function (err) {
        if (err && err.name === 'AbortError') throw new Error('응답이 너무 오래 걸려요(60초). 다시 시도해 주세요.');
        if (err && err instanceof TypeError) throw new Error('네트워크 또는 CORS 오류예요. 키와 인터넷 연결을 확인해 주세요.');
        throw err;
      })
      .finally(function () { clearTimeout(timer); });
  }

  function callProvider(provider, sys, user) {
    var s = state.settings;
    var key = (s.keys[provider] || '').trim();

    if (provider === 'gemini') {
      var model = (s.models.gemini || DEFAULT_SETTINGS.models.gemini).trim();
      var url = 'https://generativelanguage.googleapis.com/v1beta/models/' +
        encodeURIComponent(model) + ':generateContent?key=' + encodeURIComponent(key);
      return postJSON(url, {}, {
        systemInstruction: { parts: [{ text: sys }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: { temperature: 0.85, maxOutputTokens: 1024 }
      }).then(function (data) {
        var cand = data && data.candidates && data.candidates[0];
        var text = ((cand && cand.content && cand.content.parts) || []).map(function (p) { return p.text || ''; }).join('').trim();
        if (!text) {
          var why = data && data.promptFeedback && data.promptFeedback.blockReason;
          throw new Error(why ? ('안전 정책으로 차단됐어요(' + why + ')') :
            '빈 응답이 왔어요. 모델 이름(' + model + ')과 키를 확인해 주세요.');
        }
        return text;
      });
    }

    if (provider === 'openai') {
      var om = (s.models.openai || DEFAULT_SETTINGS.models.openai).trim();
      return postJSON('https://api.openai.com/v1/chat/completions',
        { Authorization: 'Bearer ' + key },
        {
          model: om,
          messages: [{ role: 'system', content: sys }, { role: 'user', content: user }],
          temperature: 0.85,
          max_tokens: 1024
        }).then(function (data) {
          var text = data && data.choices && data.choices[0] && data.choices[0].message && data.choices[0].message.content;
          if (!text) throw new Error('빈 응답이 왔어요. 모델 이름(' + om + ')을 확인해 주세요.');
          return String(text).trim();
        });
    }

    if (provider === 'claude') {
      var cm = (s.models.claude || DEFAULT_SETTINGS.models.claude).trim();
      return postJSON('https://api.anthropic.com/v1/messages', {
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      }, {
        model: cm,
        max_tokens: 1024,
        temperature: 0.85,
        system: sys,
        messages: [{ role: 'user', content: user }]
      }).then(function (data) {
        var text = ((data && data.content) || []).filter(function (p) { return p.type === 'text'; })
          .map(function (p) { return p.text; }).join('\n').trim();
        if (!text) throw new Error('빈 응답이 왔어요. 모델 이름(' + cm + ')을 확인해 주세요.');
        return text;
      });
    }

    return Promise.reject(new Error('지원하지 않는 제공자예요.'));
  }

  /* ── 체험 모드 응답 ─────────────────────── */
  function snippet(text) {
    var t = String(text || '')
      .replace(/@\s*전체\s*회의/g, '')
      .replace(/@[가-힣A-Za-z0-9_]+/g, '')
      .replace(/(짜|만들어|뽑아|정리해|알려|추천해|고쳐|잡아|해)\s*줘[.!?~]*$/g, '')
      .replace(/[.!?~]+$/g, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (!t) return '이번 일';
    return t.length > 28 ? t.slice(0, 28) + '…' : t;
  }
  function pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

  function demoReply(member, userText, prior, opts) {
    var t = snippet(userText);
    var lead = !!(opts && opts.summary);

    if (lead) {
      var first = prior && prior[0] ? prior[0].name : '팀원';
      return pick([
        '정리하면 이렇게 가면 됩니다.\n1) 주제를 한 문장으로 좁히기\n2) 독자가 궁금해할 비교·가격·사용 상황 넣기\n3) 마지막에 한 줄 요약과 다음 행동 붙이기\n\n다음 할 일: 제목 3개 뽑기 → 첫 문단 쓰기 → 사진 3장 넣기\n\n지금은 체험 모드라 역할 연기로 정리했어요. ⚙️에서 Gemini 키를 넣으면 진짜 팀 회의가 됩니다.',
        '결론부터 말씀드리면 오늘 안에 초안까지 가능해요.\n· ' + first + '가 잡은 방향으로 제목 2개만 먼저\n· 본문은 소제목 3개로 800~1,200자\n· 마지막에 가격·스펙 표 한 줄\n\n바로 시작할까요? (체험 모드 · ⚙️에서 Gemini 키를 연결하면 실제 AI가 정리해요)'
      ]);
    }

    var role = (member.role || '') + ' ' + (member.name || '');
    if (/기획|트렌드|키워드/.test(role) || member.id === 'planner') {
      return pick([
        '키워드는 이렇게 잡아보세요.\n· 메인: ' + t + '\n· 서브: 추천, 비교, 가성비, 원룸\n· 제목안: "' + t + ' 3가지 비교"\n발행은 저녁 7~9시가 검색 유입에 유리해요.',
        '지금 검색 흐름에서는 비교·가격 키워드가 붙을 때 유입이 커져요.\n· 목차: 도입(고민) → 3개 비교 → 추천 1개 → 주의점\n· 제목에 숫자(3가지)와 대상(원룸·사무실)을 넣기\n주제: ' + t
      ]);
    }
    if (/문체|가독성|편집|에디터/.test(role) || member.id === 'editor') {
      return pick([
        '첫 문단은 결론부터 시작해 보세요.\n· 한 문단은 3줄 넘기지 않기\n· 소제목 3개로 끊고, 마지막에 한 줄 요약\n· 긴 문장은 둘로 쪼개기\n이것만 해도 모바일에서 읽는 속도가 달라져요.',
        '지금 흐름은 좋은데 설명이 길어요.\n· 접속사("그래서", "또한")를 절반만 남기기\n· 같은 말 반복은 지우고 숫자·사례로 바꾸기\n· 강조는 굵게 한 군데만\n이 세 가지만 해도 훨씬 잘 읽혀요.'
      ]);
    }
    if (/비판|검증|독자/.test(role) || member.id === 'reader') {
      return pick([
        '솔직히 말할게요. 첫 화면에서 광고인지 정보인지 안 보이면 바로 나가요.\n· 가격대와 단점이 없으면 신뢰가 안 가요\n· 실제 사용 상황(원룸? 사무실?)을 먼저 말해주세요\n· "최고", "완벽" 같은 표현은 근거가 있을 때만',
        '읽다가 두 군데서 나갔어요.\n1) "최고", "완벽" 같은 표현은 근거가 없으면 빼주세요\n2) 스펙만 나열하면 비교를 못 해요 — 표로 3개만\n3) 마지막에 "그래서 뭘 사야 하는데?"에 답이 없어요\n주제: ' + t
      ]);
    }
    return pick([
      member.name + ' 역할로 보면 이렇게 정리됩니다.\n· 주제: ' + t + '\n· 누구를 위한 건지 한 줄로\n· 무엇을 비교할지 2~3개\n· 어떤 결론을 줄지 한 문장',
      '제 담당(' + (member.role || '팀원') + ')에서 보면,\n· 핵심: ' + t + '\n· 다음 단계: 초안 1개 먼저 만들고 회의 다시 부르기'
    ]);
  }

  /* ── 답변 흐름 ──────────────────────────── */
  function askMember(member, userText, prior, opts) {
    var provider = activeProvider();
    if (provider === 'demo') {
      return new Promise(function (resolve) {
        setTimeout(function () {
          resolve({ text: demoReply(member, userText, prior, opts), demo: true });
        }, 480 + Math.random() * 520);
      });
    }
    return callProvider(provider, systemPrompt(member, opts), userPrompt(member, userText, prior, opts))
      .then(function (text) { return { text: text, demo: false }; });
  }

  function speak(member, userText, prior, opts) {
    if (!member) return Promise.resolve(false);
    state.typing = [member];
    renderChat();
    stageThink(member.id);
    return askMember(member, userText, prior, opts).then(function (out) {
      state.typing = [];
      stageSay(member.id, out.text);
      pushMessage({
        who: 'member', memberId: member.id, name: member.name, emoji: member.emoji,
        role: member.role, lead: !!member.lead, demo: out.demo, text: out.text, ts: Date.now()
      });
      if (prior) prior.push({ name: member.name, text: out.text });
      renderChat();
      return true;
    }).catch(function (err) {
      state.typing = [];
      var c = stageChar(member.id);
      if (c && c.el) c.el.classList.remove('thinking');
      stageBubble(member.id, '연결이 잠깐 끊겼어요', 2600);
      pushMessage({
        who: 'system', err: true,
        text: '⚠️ ' + member.name + ' 답변 실패: ' + (err && err.message ? err.message : '알 수 없는 오류') +
          '\n⚙️ 설정에서 키·모델을 확인하거나 체험 모드로 바꿔 주세요.',
        ts: Date.now()
      });
      renderChat();
      return false;
    });
  }

  function runMeeting(userText) {
    var prior = [];
    var attendees = state.members.filter(function (m) { return m.active && !m.lead; });
    var lead = getLead();
    var chain = Promise.resolve(true);
    attendees.forEach(function (m) {
      chain = chain.then(function () { return speak(m, userText, prior, {}); });
    });
    if (lead) {
      chain = chain.then(function () { return speak(lead, userText, prior, { summary: true }); });
    }
    return chain.then(function () {
      if (!prior.length) return;
    });
  }

  function findMentions(text) {
    var found = [];
    var sorted = state.members.slice().sort(function (a, b) {
      return Math.max(b.mention.length, b.name.length) - Math.max(a.mention.length, a.name.length);
    });
    sorted.forEach(function (m) {
      var keys = [m.mention, m.name].filter(Boolean);
      for (var i = 0; i < keys.length; i++) {
        var needle = '@' + keys[i];
        if (text.indexOf(needle) !== -1) { found.push(m); break; }
      }
    });
    return state.members.filter(function (m) { return found.indexOf(m) !== -1; });
  }

  function respond(text) {
    var meeting = /@\s*전체\s*회의/.test(text);
    var targets = meeting ? [] : findMentions(text);
    state.busy = true;
    updateComposerState();
    renderMentions();

    var job;
    if (meeting) {
      var attendees = state.members.filter(function (m) { return m.active; }).map(function (m) { return m.id; });
      stageMeetingOn(attendees);
      job = runMeeting(text);
    } else if (targets.length) {
      stageCall(targets.map(function (m) { return m.id; }));
      var chain = Promise.resolve(true);
      targets.forEach(function (m) {
        chain = chain.then(function () { return speak(m, text, null, {}); });
      });
      job = chain;
    } else {
      var lead = getLead();
      if (lead) stageCall([lead.id]);
      job = speak(lead, text, null, {});
    }

    return job.catch(function (err) {
      pushMessage({ who: 'system', err: true, text: '⚠️ ' + (err && err.message ? err.message : '오류가 났어요'), ts: Date.now() });
      renderChat();
    }).then(function () {
      state.busy = false;
      state.typing = [];
      updateComposerState(true);
      renderMentions();
      renderChat();
      stageStandDown();
    });
  }

  function updateComposerState(focus) {
    var btn = $('#btnSend');
    var input = $('#input');
    btn.disabled = state.busy;
    input.placeholder = state.busy ? '팀원이 답하는 중…' : '하고 싶은 일을 적고 @전체회의 를 눌러요';
    if (focus && !state.busy) { try { input.focus(); } catch (e) {} }
  }

  function send() {
    if (state.busy) { toast('아직 팀원이 답하는 중이에요'); return; }
    var input = $('#input');
    var text = (input.value || '').trim();
    if (!text) { input.focus(); return; }
    input.value = '';
    writeText(LS.draft, '');
    autoGrow();
    pushMessage({ who: 'me', text: text, ts: Date.now() });
    renderChat();
    respond(text);
  }

  function autoGrow() {
    var el = $('#input');
    el.style.height = 'auto';
    el.style.height = Math.min(el.scrollHeight, 120) + 'px';
  }

  /* ── 팀원 관리 ──────────────────────────── */
  function uniqueMention(name, exceptId) {
    var base = String(name || '팀원').replace(/\s+/g, '').slice(0, 10) || '팀원';
    var taken = state.members.filter(function (m) { return m.id !== exceptId; }).map(function (m) { return m.mention; });
    var out = base, n = 2;
    while (taken.indexOf(out) !== -1) { out = base.slice(0, 8) + n; n++; }
    return out;
  }

  function renderMembersSheet() {
    var ul = $('#memberList');
    ul.innerHTML = state.members.map(function (m) {
      return '<li class="mrow">' +
        '<span class="av" aria-hidden="true">' + esc(m.emoji) + '</span>' +
        '<span class="mb"><b>' + esc(m.name) +
          (m.lead ? ' <span class="flag">팀장</span>' : '') +
          (!m.active ? ' <span class="flag off">회의 제외</span>' : '') +
        '</b><small>' + esc(m.role || '역할 없음') + ' · @' + esc(m.mention) + '</small></span>' +
        '<span class="tools">' +
          '<button class="tiny" type="button" data-edit="' + esc(m.id) + '">수정</button>' +
          '<button class="tiny del" type="button" data-del="' + esc(m.id) + '">삭제</button>' +
        '</span></li>';
    }).join('');

    $$('#memberList [data-edit]').forEach(function (b) {
      b.addEventListener('click', function () { startEdit(b.dataset.edit); });
    });
    $$('#memberList [data-del]').forEach(function (b) {
      b.addEventListener('click', function () { removeMember(b.dataset.del); });
    });
  }

  function resetMemberForm() {
    state.editingId = '';
    $('#editId').value = '';
    $('#mEmoji').value = '🙂';
    $('#mName').value = '';
    $('#mRole').value = '';
    $('#mActive').checked = true;
    $('#addTitle').textContent = '팀원 추가';
    $('#btnMemberSave').textContent = '추가하기';
    $('#btnMemberCancel').hidden = true;
  }

  function startEdit(id) {
    var m = getMember(id);
    if (!m) return;
    state.editingId = id;
    $('#editId').value = id;
    $('#mEmoji').value = m.emoji;
    $('#mName').value = m.name;
    $('#mRole').value = m.role;
    $('#mActive').checked = m.active;
    $('#addTitle').textContent = m.name + ' 수정';
    $('#btnMemberSave').textContent = '저장';
    $('#btnMemberCancel').hidden = false;
    $('#mName').focus();
  }

  function saveMember() {
    var name = ($('#mName').value || '').trim();
    var role = ($('#mRole').value || '').trim();
    var emoji = ($('#mEmoji').value || '🙂').trim() || '🙂';
    var active = $('#mActive').checked;
    if (!name) { toast('이름을 적어 주세요'); $('#mName').focus(); return; }
    if (name.length > 12) name = name.slice(0, 12);

    if (state.editingId) {
      var m = getMember(state.editingId);
      if (!m) { resetMemberForm(); return; }
      var oldName = m.name;
      var oldSpaceless = oldName.replace(/\s+/g, '');
      m.name = name;
      m.emoji = emoji.slice(0, 4);
      m.role = role.slice(0, 30);
      m.active = active;
      if (!m.mention || m.mention === oldName || m.mention === oldSpaceless) {
        m.mention = uniqueMention(name, m.id);
      }
      toast(name + ' 정보를 저장했어요');
    } else {
      if (state.members.length >= 10) { toast('팀원은 10명까지 만들 수 있어요'); return; }
      state.members.push({
        id: 'm' + Date.now().toString(36),
        emoji: emoji.slice(0, 4),
        name: name,
        mention: uniqueMention(name),
        role: role.slice(0, 30),
        persona: '너는 "' + name + '" 역할을 맡은 팀원이다. 역할: ' + (role || '팀원') + '. 맡은 관점에서만 짧게 의견을 낸다.',
        lead: false,
        active: active
      });
      toast(name + ' 팀원을 추가했어요');
    }
    saveMembers();
    resetMemberForm();
    renderMembersSheet();
    renderMentions();
    renderRoom();
    stageBuild();
  }

  function removeMember(id) {
    if (state.members.length <= 1) { toast('팀원이 최소 한 명은 있어야 해요'); return; }
    var m = getMember(id);
    if (!m) return;
    if (!window.confirm('"' + m.name + '" 팀원을 삭제할까요?')) return;
    state.members = state.members.filter(function (x) { return x.id !== id; });
    if (!state.members.some(function (x) { return x.lead; })) {
      state.members[0].lead = true;
      toast(m.name + ' 삭제 · ' + state.members[0].name + '이(가) 팀장을 맡아요', 3200);
    } else {
      toast(m.name + ' 팀원을 삭제했어요');
    }
    saveMembers();
    if (state.editingId === id) resetMemberForm();
    renderMembersSheet();
    renderMentions();
    renderRoom();
    stageBuild();
  }

  /* ── 회의록 ─────────────────────────────── */
  function buildMeetingPrompt() {
    var input = $('#input');
    var typed = input ? input.value.trim() : '';
    var lastUser = '';
    for (var i = state.messages.length - 1; i >= 0; i--) {
      if (state.messages[i].who === 'me') { lastUser = state.messages[i].text; break; }
    }
    var topic = typed || String(lastUser).replace(/@\s*전체\s*회의/g, '').replace(/@[가-힣A-Za-z0-9_]+/g, '').trim();
    var team = state.members.filter(function (m) { return m.active || m.lead; }).map(function (m) {
      return '- ' + m.emoji + ' ' + m.name + ' (' + (m.role || '팀원') + ')';
    }).join('\n');
    return [
      '너는 김대웅님의 개인 AI 전담팀이다. 아래 팀원 역할로 회의를 진행해줘.',
      '',
      '[팀원]',
      team,
      '',
      '[대웅님 요청]',
      topic || '(여기에 요청을 적어 넣으세요. 예: 겨울 가습기 추천 글 제목이랑 구성 잡아줘)',
      '',
      '[진행 방식]',
      '1. 팀장을 뺀 팀원이 위 순서대로 각 3~5줄씩 답한다. 앞 팀원의 말을 보고 보태거나 반박한다.',
      '2. 팀장은 마지막에 "결론 2~3줄 + 다음 할 일 2~3개"로 정리한다.',
      '3. 한국어 존댓말, 인사말 없이 바로 본론. 발언은 각각 600자 이내.'
    ].join('\n');
  }

  function copyMeetingPrompt() {
    copyText(buildMeetingPrompt()).then(function (ok) {
      toast(ok ? '회의 프롬프트를 복사했어요 · ChatGPT·Gemini에 붙여넣기' : '복사가 막혔어요 · 직접 복사해 주세요', 3400);
    });
  }
  function buildMinutes() {
    var now = new Date();
    var lines = [
      '# 피쿠리 AI 전담팀 회의록',
      '',
      '- 일시: ' + now.toLocaleString('ko-KR'),
      '- 팀원: ' + state.members.map(function (m) { return m.name + '(' + (m.role || '팀원') + ')'; }).join(', '),
      '- 대화: ' + state.messages.filter(function (m) { return m.who !== 'system'; }).length + '개',
      '',
      '## 대화',
      ''
    ];
    if (!state.messages.length) lines.push('(아직 대화가 없어요)');
    state.messages.forEach(function (m) {
      if (m.who === 'me') lines.push('**나**: ' + m.text, '');
      else if (m.who === 'member') lines.push('**' + m.name + '** (' + (m.role || '팀원') + '): ' + m.text, '');
      else lines.push('> ' + String(m.text).replace(/\n/g, ' '), '');
    });
    return lines.join('\n');
  }

  function exportMinutes() {
    if (!state.messages.length) { toast('아직 회의록이 없어요'); return; }
    var text = buildMinutes();
    var d = new Date();
    var stamp = d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2);
    try {
      var blob = new Blob([text], { type: 'text/markdown;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = '피쿠리-회의록-' + stamp + '.md';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(url); a.remove(); }, 800);
      toast('회의록을 .md 파일로 내보냈어요');
    } catch (e) {
      copyText(text).then(function (ok) {
        toast(ok ? '다운로드가 막혀서 복사했어요' : '내보내기가 막혔어요');
      });
    }
  }

  /* ── 시트 ───────────────────────────────── */
  function openSheet(id) {
    var ov = $('#overlay');
    ov.hidden = false;
    $$('.sheet', ov).forEach(function (s) { s.hidden = (s.id !== id); });
    if (id === 'sheet-settings') fillSettingsForm();
    if (id === 'sheet-members') { resetMemberForm(); renderMembersSheet(); }
  }
  function closeSheet() {
    var ov = $('#overlay');
    ov.hidden = true;
    $$('.sheet', ov).forEach(function (s) { s.hidden = true; });
  }

  function fillSettingsForm() {
    state.draftProvider = state.settings.provider;
    syncProviderUI();
    ['gemini', 'openai', 'claude'].forEach(function (p) {
      $('#key-' + p).value = state.settings.keys[p] || '';
      $('#model-' + p).value = state.settings.models[p] || DEFAULT_SETTINGS.models[p];
    });
  }

  function syncProviderUI() {
    $$('#provList .prov').forEach(function (b) {
      b.setAttribute('aria-pressed', String(b.dataset.prov === state.draftProvider));
    });
    ['gemini', 'openai', 'claude'].forEach(function (p) {
      $('#panel-' + p).hidden = (state.draftProvider !== p);
    });
  }

  function saveSettingsForm() {
    var keys = {}, models = {};
    ['gemini', 'openai', 'claude'].forEach(function (p) {
      keys[p] = ($('#key-' + p).value || '').trim();
      models[p] = ($('#model-' + p).value || '').trim() || DEFAULT_SETTINGS.models[p];
    });
    state.settings.provider = state.draftProvider;
    state.settings.keys = keys;
    state.settings.models = models;
    saveSettings();
    renderTop();
    if (activeProvider() === 'demo') {
      pushMessage({ who: 'system', text: state.draftProvider === 'demo'
        ? '체험 모드로 바꿨어요. 팀원 역할을 시뮬레이션해서 답합니다.'
        : '키가 비어 있어서 체험 모드로 동작해요. ⚙️에서 키를 넣어 주세요.', ts: Date.now() });
      renderChat();
    } else {
      pushMessage({ who: 'system', text: providerName() + ' 연결 완료. 이제 팀원들이 실제 AI로 답합니다.', ts: Date.now() });
      renderChat();
    }
    closeSheet();
    toast('설정을 저장했어요');
  }

  function wipeKeys() {
    if (!window.confirm('저장된 API 키를 모두 지울까요? (대화는 남아요)')) return;
    state.settings.keys = { gemini: '', openai: '', claude: '' };
    state.settings.provider = 'demo';
    state.draftProvider = 'demo';
    saveSettings();
    fillSettingsForm();
    renderTop();
    toast('키를 지웠어요 · 체험 모드로 동작합니다');
  }

  /* ── 비서실 ─────────────────────────────── */
  function initOffice() {
    var d = new Date();
    var week = ['일', '월', '화', '수', '목', '금', '토'][d.getDay()];
    var label = $('#todayLabel');
    if (label) label.textContent = (d.getMonth() + 1) + '월 ' + d.getDate() + '일 ' + week + '요일';

    // 체크리스트
    var checks = readJSON(LS.checks, {});
    if (!checks || typeof checks !== 'object') checks = {};
    var boxes = $$('input[type="checkbox"][data-key]');
    var doneTxt = $('#doneTxt'), leftTxt = $('#leftTxt'),
        headCount = $('#headCount'), barFill = $('#barFill');

    function paint() {
      var done = 0;
      boxes.forEach(function (cb) {
        var item = cb.closest('.item');
        if (checks[cb.dataset.key]) {
          cb.checked = true; done++;
          if (item) item.classList.add('done');
        } else {
          cb.checked = false;
          if (item) item.classList.remove('done');
        }
      });
      var total = boxes.length;
      if (doneTxt) doneTxt.textContent = String(done);
      if (leftTxt) leftTxt.textContent = String(total - done);
      if (headCount) headCount.textContent = done + ' / ' + total;
      if (barFill) barFill.style.width = total ? (done / total * 100).toFixed(1) + '%' : '0%';
    }
    boxes.forEach(function (cb) {
      cb.addEventListener('change', function () {
        if (cb.checked) checks[cb.dataset.key] = true; else delete checks[cb.dataset.key];
        writeJSON(LS.checks, checks);
        paint();
      });
    });
    var reset = $('#resetChecks');
    if (reset) reset.addEventListener('click', function () {
      checks = {};
      writeJSON(LS.checks, checks);
      paint();
      toast('체크를 초기화했어요');
    });
    paint();

    // 필터
    $$('.fbtn').forEach(function (b) {
      b.addEventListener('click', function () {
        var f = b.dataset.filter;
        $$('.fbtn').forEach(function (o) { o.setAttribute('aria-pressed', String(o === b)); });
        $$('.card[data-cat]').forEach(function (c) { c.hidden = !(f === 'all' || c.dataset.cat === f); });
      });
    });

    // AI 허브
    var aiq = $('#aiq');
    var aiCount = $('#aiCount');
    var AI_PLACES = {
      gemini: { name: 'Gemini', url: 'https://gemini.google.com/app' },
      claude: { name: 'Claude', url: 'https://claude.ai/new' },
      gpt: { name: 'ChatGPT', url: 'https://chatgpt.com/' }
    };
    function aiText() { return aiq ? aiq.value.trim() : ''; }
    function syncCount() {
      if (!aiCount) return;
      var n = aiText().length;
      aiCount.textContent = n ? n + '자 작성됨 · 아래 버튼을 누르면 복사돼요' : '질문을 비워 두고 열어도 돼요';
    }
    function openPlace(url) {
      var w = null;
      try { w = window.open(url, '_blank'); } catch (e) { w = null; }
      if (!w) { toast('팝업이 막혔어요 · 주소창 오른쪽에서 팝업을 허용해 주세요', 3600); return false; }
      try { w.opener = null; } catch (e) {}
      return true;
    }
    if (aiq) {
      var draft = readText(LS.aiq);
      if (draft) aiq.value = draft;
      aiq.addEventListener('input', function () { writeText(LS.aiq, aiq.value); syncCount(); });
    }
    $$('#aiPrompts .pf').forEach(function (b) {
      b.addEventListener('click', function () {
        if (!aiq) return;
        var p = b.dataset.prompt || '';
        aiq.value = aiq.value.trim() ? aiq.value.replace(/\s+$/, '') + '\n' + p : p;
        writeText(LS.aiq, aiq.value);
        syncCount();
        aiq.focus();
      });
    });
    $$('.ai-btn').forEach(function (b) {
      b.addEventListener('click', function () {
        var kind = b.dataset.ai;
        var p = AI_PLACES[kind];
        if (!p) return;
        var text = aiText();
        var url = (kind === 'gpt' && text) ? 'https://chatgpt.com/?q=' + encodeURIComponent(text) : p.url;
        if (!text) { if (openPlace(url)) toast(p.name + ' 열었어요'); return; }
        copyText(text).then(function (ok) {
          if (!openPlace(url)) return;
          toast(ok ? p.name + '에 질문을 담아 열었어요' : p.name + ' 창을 열었어요 · 질문은 직접 복사해 주세요');
        });
      });
    });
    var aiCopy = $('#aiCopy');
    if (aiCopy) aiCopy.addEventListener('click', function () {
      var text = aiText();
      if (!text) { toast('먼저 질문을 적어 주세요'); if (aiq) aiq.focus(); return; }
      copyText(text).then(function (ok) { toast(ok ? '질문이 복사됐어요' : '복사가 막혔어요 · 직접 복사해 주세요'); });
    });
    syncCount();
  }

  /* ── 🏢 가상 사무실 스테이지 ───────────────── */
  var STG = {
    chars: [],
    meeting: false,
    reduced: false,
    tick: null,
    clock: null
  };

  var STG_SHIRT = ['#F2C14E', '#5B9BE8', '#A98BE0', '#EF8A7A', '#6EC6B4', '#E39AC8', '#93C26A', '#E9A65B', '#7FA8E0', '#C9A3E8'];
  var STG_SKIN = ['#FFDCC2', '#F6C7A1', '#FFE6D2', '#EDB78E'];
  var STG_HAIR = ['#3B2E28', '#4A3A2C', '#2F2A3A', '#5B4636'];

  /* 평상시 캐릭터들이 잠깐 들르는 자리 (스테이지 대비 %) */
  var STG_SPOTS = [
    { x: 84, y: 89, act: '커피 내리는 중' },
    { x: 62, y: 72, act: '회의 자리 정리 중' },
    { x: 12, y: 85, act: '기지개 켜는 중' },
    { x: 45, y: 94, act: '사무실 산책 중' },
    { x: 7, y: 77, act: '화분에 물 주는 중' }
  ];

  function stageColor(m, i) {
    if (m.lead) return '#3FBF7F';
    if (m.id === 'planner') return '#F2C14E';
    if (m.id === 'editor') return '#5B9BE8';
    if (m.id === 'reader') return '#A98BE0';
    return STG_SHIRT[i % STG_SHIRT.length];
  }

  /* 귀여운 2D 캐릭터 (SVG) — 발끝이 원점(0,0), 44x62 */
  function stageSprite(m, shirt, idx) {
    var lead = !!m.lead;
    var skin = lead ? '#4CC98A' : STG_SKIN[idx % STG_SKIN.length];
    var hair = lead ? '#2E9E62' : STG_HAIR[idx % STG_HAIR.length];
    var eye = '#2A2A2A';
    var s = '<svg viewBox="0 0 44 62" aria-hidden="true">';
    s += '<ellipse cx="22" cy="57.6" rx="9.4" ry="2.3" fill="rgba(30,60,42,.16)"/>';
    s += '<rect x="15.3" y="44.6" width="4.7" height="10.8" rx="2.35" fill="#3D4A43"/>';
    s += '<rect x="24" y="44.6" width="4.7" height="10.8" rx="2.35" fill="#3D4A43"/>';
    s += '<ellipse cx="17.6" cy="55.7" rx="3.4" ry="2" fill="#26332C"/>';
    s += '<ellipse cx="26.4" cy="55.7" rx="3.4" ry="2" fill="#26332C"/>';
    s += '<rect x="11.4" y="27.4" width="21.2" height="19.6" rx="9.2" fill="' + shirt + '"/>';
    s += '<rect class="arm arm-l" x="7.4" y="29.4" width="4.9" height="13" rx="2.45" fill="' + shirt + '"/>';
    s += '<rect class="arm arm-r" x="31.7" y="29.4" width="4.9" height="13" rx="2.45" fill="' + shirt + '"/>';
    s += '<path d="M17.8 27.9h8.4l-1.5 2.5h-5.4z" fill="rgba(255,255,255,.38)"/>';
    if (lead) {
      s += '<text x="22" y="42" text-anchor="middle" font-size="12.5" font-weight="900" fill="#FFFFFF" opacity=".96">ㅍ</text>';
    } else {
      s += '<text x="22" y="42.4" text-anchor="middle" font-size="9.6">' + esc(m.emoji || '🙂') + '</text>';
    }
    s += '<circle cx="22" cy="18.3" r="12.1" fill="' + skin + '"/>';
    if (lead) {
      s += '<path d="M14.9 7.2 17.3 3.4 22 6.5 26.7 3.4 29.1 7.2z" fill="#F7C948" stroke="#E2AC34" stroke-width=".5" stroke-linejoin="round"/>';
    } else {
      s += '<path d="M9.9 18.7a12.1 12.1 0 0 1 24.2 0q-2.4-7.5-12.1-7.5T9.9 18.7z" fill="' + hair + '"/>';
      if (idx % 3 === 1) s += '<circle cx="22" cy="5.2" r="3.1" fill="' + hair + '"/>';
      if (idx % 3 === 2) s += '<path d="M9.7 17.4q3.6 2.6 7.2 1.4" stroke="' + hair + '" stroke-width="1.7" fill="none" stroke-linecap="round"/>';
      if (m.id === 'reader') s += '<path d="M28.4 8.2q4.6 2.4 4.4 7.4" stroke="' + hair + '" stroke-width="1.7" fill="none" stroke-linecap="round"/>';
    }
    if (m.id === 'reader') {
      s += '<g fill="none" stroke="#2A2A2A" stroke-width="1.05"><circle cx="17.5" cy="19.5" r="4.3"/><circle cx="26.5" cy="19.5" r="4.3"/><path d="M21.8 19.5h.4"/></g>';
    }
    s += '<ellipse cx="17.4" cy="19.4" rx="1.45" ry="1.85" fill="' + eye + '"/>';
    s += '<ellipse cx="26.6" cy="19.4" rx="1.45" ry="1.85" fill="' + eye + '"/>';
    s += '<circle cx="17.9" cy="18.7" r=".5" fill="#fff"/><circle cx="27.1" cy="18.7" r=".5" fill="#fff"/>';
    s += '<ellipse cx="13.5" cy="22.6" rx="2" ry="1.25" fill="#F5938A" opacity=".42"/>';
    s += '<ellipse cx="30.5" cy="22.6" rx="2" ry="1.25" fill="#F5938A" opacity=".42"/>';
    s += '<path d="M19.9 23.6q2.1 1.7 4.2 0" stroke="' + eye + '" stroke-width="1.05" fill="none" stroke-linecap="round"/>';
    s += '</svg>';
    return s;
  }

  function stageDeskHTML(m, i, left, width) {
    var lead = !!m.lead;
    return '<div class="dsk' + (lead ? ' lead' : '') + '" style="left:' + left.toFixed(2) + '%;width:' + width.toFixed(2) + '%;z-index:' + (468 + i) + '">' +
      '<span class="chair"></span>' +
      '<span class="top"></span>' +
      '<span class="front"></span>' +
      '<span class="mon"><i></i>' + (lead ? '<i></i>' : '') + '</span>' +
      '<span class="note n1"></span><span class="note n2"></span>' +
      '<span class="books"></span>' +
      '<span class="mug"></span>' +
      (lead ? '<span class="plate">ㅍ</span>' : '') +
      '</div>';
  }

  function stageBuild() {
    var desksEl = $('#stDesks'), charsEl = $('#stChars');
    if (!desksEl || !charsEl) return;
    var list = state.members.length ? state.members : [];
    var n = Math.max(1, list.length);
    var slot = 94 / n;
    var deskHTML = '', charHTML = '';
    STG.chars = [];
    list.forEach(function (m, i) {
      var cx = 3 + slot * (i + 0.5);
      var w = Math.min(slot * 0.9, 26);
      var shirt = stageColor(m, i);
      deskHTML += stageDeskHTML(m, i, cx - w / 2, w);
      var homeY = 56;
      charHTML += '<button class="char' + (m.active ? '' : ' off') + '" type="button" data-id="' + esc(m.id) + '"' +
        ' style="left:' + cx.toFixed(2) + '%;top:' + homeY + '%;z-index:' + Math.round(homeY * 10) + '"' +
        ' aria-label="' + esc(m.name) + ' 부르기">' +
          '<span class="halo" aria-hidden="true"></span>' +
          '<span class="bubble" aria-hidden="true"></span>' +
          '<span class="spr" aria-hidden="true"><span class="spr-in">' + stageSprite(m, shirt, i) + '</span></span>' +
          '<span class="nm">' + esc(m.name) + '</span>' +
        '</button>';
      STG.chars.push({
        id: m.id,
        name: m.name,
        el: null,
        home: { x: cx, y: homeY },
        x: cx, y: homeY,
        busy: false,
        act: '자리에서 작업 중',
        nextAt: Date.now() + 2200 + Math.random() * 6500
      });
    });
    desksEl.innerHTML = deskHTML;
    charsEl.innerHTML = charHTML;
    STG.chars.forEach(function (c) {
      c.el = charsEl.querySelector('.char[data-id="' + c.id + '"]');
      if (c.el) c.el.addEventListener('click', function () { stageTap(c.id); });
    });
    STG.meeting = false;
    stageSub('');
    stageTimeScene();
  }

  function stageChar(id) {
    for (var i = 0; i < STG.chars.length; i++) if (STG.chars[i].id === id) return STG.chars[i];
    return null;
  }

  function stageMove(c, x, y, ms) {
    c.x = x; c.y = y;
    if (c.el) {
      c.el.style.transitionDuration = (ms || 1500) + 'ms';
      c.el.style.left = x + '%';
      c.el.style.top = y + '%';
      c.el.style.zIndex = String(Math.round(y * 10));
    }
    clearTimeout(c.walkT);
    if (c.el) c.el.classList.add('walking');
    c.walkT = setTimeout(function () {
      if (c.el) c.el.classList.remove('walking');
    }, (ms || 1500) + 60);
  }

  function stageBubble(id, text, ttl) {
    var c = stageChar(id);
    if (!c || !c.el) return;
    var b = c.el.querySelector('.bubble');
    if (!b) return;
    b.textContent = text;
    b.classList.add('show');
    clearTimeout(c.bubT);
    if (ttl) c.bubT = setTimeout(function () { b.classList.remove('show'); }, ttl);
  }

  function stageThink(id) {
    var c = stageChar(id);
    if (!c) return;
    if (c.el) c.el.classList.add('thinking');
    c.act = '생각 중…';
    stageBubble(id, c.name + ' 생각 중…', 0);
  }

  function stageSay(id, text) {
    var c = stageChar(id);
    if (!c) return;
    if (c.el) { c.el.classList.remove('thinking'); c.el.classList.add('talking'); }
    c.act = '답하는 중';
    var t = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
    if (t.length > 30) t = t.slice(0, 30) + '…';
    stageBubble(id, t || '네, 맡았어요!', 3400);
    clearTimeout(c.talkT);
    c.talkT = setTimeout(function () { if (c.el) c.el.classList.remove('talking'); }, 2800);
  }

  function stageSub(txt) {
    var el = $('#stageSub');
    if (!el) return;
    if (txt) { el.textContent = txt; return; }
    var total = state.members.length;
    var inRoom = state.members.filter(function (m) { return m.active; }).length;
    el.textContent = STG.meeting
      ? '회의 중 · ' + inRoom + '명'
      : total + '명 근무 중' + (inRoom < total ? ' · 회의 ' + inRoom + '명' : '');
  }

  function stageMeetingOn(ids) {
    var list = STG.chars.filter(function (c) { return ids.indexOf(c.id) !== -1; });
    if (!list.length) return;
    STG.meeting = true;
    var n = list.length;
    list.forEach(function (c, i) {
      var a = -Math.PI / 2 + (i * 2 * Math.PI) / n;
      c.busy = true;
      if (c.el) { c.el.classList.add('meeting'); c.el.classList.remove('called'); }
      c.act = '회의 중';
      stageMove(c, 40 + 26 * Math.cos(a), 77.5 + 12 * Math.sin(a), 1250 + i * 130);
    });
    stageSub('회의 중 · ' + n + '명');
  }

  function stageCall(ids) {
    ids.forEach(function (id) {
      var c = stageChar(id);
      if (!c) return;
      c.busy = true;
      c.act = '불려 나옴';
      if (c.el) c.el.classList.add('called');
      stageMove(c, c.home.x, Math.min(93, c.home.y + 9), 700);
    });
  }

  function stageStandDown() {
    STG.meeting = false;
    STG.chars.forEach(function (c) {
      if (c.el) c.el.classList.remove('meeting', 'called', 'thinking', 'talking');
      c.busy = false;
      c.act = '자리에서 작업 중';
      c.nextAt = Date.now() + 3000 + Math.random() * 6000;
      stageMove(c, c.home.x, c.home.y, 1300);
    });
    stageSub('');
  }

  function stageTick() {
    if (!STG.chars.length || STG.meeting) return;
    var now = Date.now();
    STG.chars.forEach(function (c) {
      if (c.busy || now < c.nextAt) return;
      if (STG.reduced) { c.nextAt = now + 9000; return; }
      c.busy = true;
      var target, act;
      if (Math.random() < 0.4) {
        target = c.home; act = '자리에서 작업 중';
      } else {
        var s = STG_SPOTS[Math.floor(Math.random() * STG_SPOTS.length)];
        target = { x: s.x + (Math.random() * 4 - 2), y: s.y + (Math.random() * 3 - 1.5) };
        act = s.act;
      }
      c.act = act;
      stageMove(c, target.x, target.y, 1500 + Math.random() * 700);
      var wait = 5200 + Math.random() * 6000;
      c.nextAt = now + wait;
      setTimeout(function () { c.busy = false; }, wait);
    });
  }

  function stageTap(id) {
    var c = stageChar(id), m = getMember(id);
    if (!c || !m) return;
    var status = STG.meeting ? '회의 중' : (c.act || '자리에서 작업 중');
    stageBubble(id, (m.role || '팀원') + ' · ' + status, 2800);
    if (state.busy) { toast('팀원이 답하는 중이에요 · 잠시 후 불러 주세요'); return; }
    addMention('@' + m.mention);
  }

  function stageTimeScene() {
    var win = $('#stWindow');
    var d = new Date();
    if (win) {
      var day = d.getHours() >= 6 && d.getHours() < 18;
      win.classList.toggle('day', day);
      win.classList.toggle('night', !day);
    }
    var hh = $('#stClock .hh'), mh = $('#stClock .mh');
    if (hh) hh.style.transform = 'translateX(-50%) rotate(' + ((d.getHours() % 12) * 30 + d.getMinutes() * 0.5) + 'deg)';
    if (mh) mh.style.transform = 'translateX(-50%) rotate(' + (d.getMinutes() * 6) + 'deg)';
  }

  function stageSetOpen(open) {
    var wrap = $('#stageWrap');
    if (!wrap) return;
    wrap.classList.toggle('collapsed', !open);
    var head = $('#btnStageToggle');
    if (head) head.setAttribute('aria-expanded', String(open));
    writeText('pikuri.office.stage.collapsed.v1', open ? '' : '1');
  }

  function initStage() {
    if (!$('#stageWrap')) return;
    STG.reduced = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    stageSetOpen(readText('pikuri.office.stage.collapsed.v1') !== '1');
    var head = $('#btnStageToggle');
    if (head) head.addEventListener('click', function () {
      stageSetOpen($('#stageWrap').classList.contains('collapsed'));
    });
    stageBuild();
    if (STG.tick) clearInterval(STG.tick);
    STG.tick = setInterval(stageTick, 1000);
    if (STG.clock) clearInterval(STG.clock);
    STG.clock = setInterval(stageTimeScene, 60000);
  }

  /* ── 화면 전환 ──────────────────────────── */
  function switchView(view) {
    $$('.tabbtn').forEach(function (b) { b.setAttribute('aria-selected', String(b.dataset.view === view)); });
    $('#view-team').hidden = (view !== 'team');
    $('#view-office').hidden = (view !== 'office');
    if (view === 'team') scrollBottom();
    else { var sc = $('#officeScroll'); if (sc) sc.scrollTop = 0; }
    writeText('pikuri.team.view.v1', view);
  }

  /* ── 설치 ───────────────────────────────── */
  var deferredPrompt = null;
  function initInstall() {
    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      deferredPrompt = e;
      var b = $('#btnInstall');
      if (b) b.hidden = false;
    });
    var install = $('#btnInstall');
    if (install) install.addEventListener('click', function () {
      if (!deferredPrompt) { toast('크롬 메뉴 ⋮ → "홈 화면에 추가"를 눌러 주세요', 4000); return; }
      deferredPrompt.prompt();
      deferredPrompt = null;
      install.hidden = true;
      closeSheet();
    });
    var help = $('#btnInstallHelp');
    if (help) help.addEventListener('click', function () {
      toast('크롬 오른쪽 위 ⋮ → "홈 화면에 추가" → "설치"를 누르면 앱처럼 열려요', 4600);
    });
    window.addEventListener('appinstalled', function () { toast('홈 화면에 추가됐어요'); });
  }

  /* ── 초기화 ─────────────────────────────── */
  function bind() {
    // 탭
    $$('.tabbtn').forEach(function (b) {
      b.addEventListener('click', function () { switchView(b.dataset.view); });
    });

    // 입력
    var input = $('#input');
    input.addEventListener('input', function () { writeText(LS.draft, input.value); autoGrow(); });
    input.addEventListener('keydown', function (e) {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        send();
      }
    });
    $('#btnSend').addEventListener('click', send);

    // 설정 시트
    $('#btnSettings').addEventListener('click', function () { openSheet('sheet-settings'); });
    $('#bannerBtn').addEventListener('click', function () { openSheet('sheet-settings'); });
    $('#btnMembers').addEventListener('click', function () { openSheet('sheet-members'); });
    $('#btnMore').addEventListener('click', function () { openSheet('sheet-more'); });
    $('#btnMembers2').addEventListener('click', function () { openSheet('sheet-members'); });

    $$('[data-close]').forEach(function (b) { b.addEventListener('click', closeSheet); });
    $('#overlay').addEventListener('click', function (e) {
      if (e.target === $('#overlay')) closeSheet();
    });
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !$('#overlay').hidden) closeSheet();
    });

    // 제공자 선택
    $$('#provList .prov').forEach(function (b) {
      b.addEventListener('click', function () {
        state.draftProvider = b.dataset.prov;
        syncProviderUI();
      });
    });
    // 키 보기
    $$('[data-reveal]').forEach(function (b) {
      b.addEventListener('click', function () {
        var el = document.getElementById(b.dataset.reveal);
        if (!el) return;
        var show = el.type === 'password';
        el.type = show ? 'text' : 'password';
        b.textContent = show ? '숨기기' : '보기';
      });
    });
    $('#btnSaveSettings').addEventListener('click', saveSettingsForm);
    $('#btnWipeKeys').addEventListener('click', wipeKeys);

    // 팀원
    $('#btnMemberSave').addEventListener('click', saveMember);
    $('#btnMemberCancel').addEventListener('click', function () { resetMemberForm(); });

    // 더보기
    $('#btnCopyPrompt').addEventListener('click', function () {
      copyMeetingPrompt();
      closeSheet();
    });
    $('#btnCopyMinutes').addEventListener('click', function () {
      if (!state.messages.length) { toast('아직 회의록이 없어요'); return; }
      copyText(buildMinutes()).then(function (ok) {
        toast(ok ? '회의록을 복사했어요 · 붙여넣기 하세요' : '복사가 막혔어요');
        if (ok) closeSheet();
      });
    });
    $('#btnExportMinutes').addEventListener('click', function () {
      exportMinutes();
      closeSheet();
    });
    $('#btnClearChat').addEventListener('click', function () {
      if (!state.messages.length) { toast('지울 대화가 없어요'); return; }
      if (!window.confirm('저장된 대화를 모두 지울까요? 되돌릴 수 없어요.')) return;
      state.messages = [];
      saveMessages();
      closeSheet();
      renderChat();
      toast('대화를 초기화했어요');
    });

    // 초안 복원
    var draft = readText(LS.draft);
    if (draft) input.value = draft;
    autoGrow();
  }

  /* ── 블로그 카드: blog.json 으로 자동 갱신 ────────────
     네이버 블로그 RSS(rss.blog.naver.com)는 CORS 헤더를 주지 않아 브라우저에서 직접 못 읽는다.
     저장소의 blog.json 을 scripts/sync-blog.py 가 정기적으로 갱신하고, 이 코드는 그것만 읽는다.
     읽기 실패(오프라인·파일 없음)면 index.html 에 박아 둔 정적 목록을 그대로 보여준다. */
  var BLOG_MAX = 6;

  /* 노출도 5단계 — blog.json 의 exposure.level 값만 그대로 쓴다. 값이 없으면 측정 전으로 둔다. */
  var EX_LEVELS = {
    very_strong: { cls: 'very-strong', label: '노출 아주 강함' },
    strong: { cls: 'strong', label: '노출 강함' },
    normal: { cls: 'normal', label: '노출 보통' },
    weak: { cls: 'weak', label: '노출 약함' },
    very_weak: { cls: 'very-weak', label: '노출 아주 약함' }
  };

  function exposureInfo(ex) {
    var lv = (ex && typeof ex === 'object' && EX_LEVELS[ex.level]) ? EX_LEVELS[ex.level] : null;
    if (!lv) {
      return { cls: 'pending', label: '노출 측정 전', note: '순위·조회 미확인 · 추측하지 않음', pending: true };
    }
    var name = String(ex.label || '').replace(/^노출\s*/, '').trim();
    return {
      cls: lv.cls,
      label: name ? '노출 ' + name : lv.label,
      note: String(ex.note || '').trim(),
      pending: false
    };
  }

  function shortStamp(value) {
    var d = new Date(value);
    if (isNaN(d.getTime())) return '';
    return ('0' + (d.getMonth() + 1)).slice(-2) + '.' + ('0' + d.getDate()).slice(-2)
      + ' ' + timeText(d.getTime());
  }

  function initBlogCard() {
    var card = $('.card[data-cat="blog"]');
    if (!card || !window.fetch) return;
    fetch('blog.json?ts=' + Date.now(), { cache: 'no-store' })
      .then(function (r) {
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      })
      .then(function (data) { renderBlogCard(card, data); })
      .catch(function () { /* 정적 목록 유지 */ });
  }

  function renderBlogCard(card, data) {
    var posts = (data && data.posts) || [];
    var list = $('.posts', card);
    if (!list || !posts.length) return;

    var blogId = data.blog_id || 'ofle14';
    var html = '';
    posts.slice(0, BLOG_MAX).forEach(function (p) {
      if (!p || !p.url || !p.title) return;
      var kind = p.badge === 'shop' ? 'shop' : 'news';
      var when = [p.date, p.time].filter(Boolean).join(' ');
      var ex = exposureInfo(p.exposure);
      html += '<li>'
        + '<a class="post" href="' + esc(p.url) + '" target="_blank" rel="noopener noreferrer">'
        + '<span class="post-tags">'
        + '<span class="badge ' + kind + '">' + esc(p.badge_label || '') + '</span>'
        + '<span class="ex ex-' + ex.cls + '">' + esc(ex.label) + '</span>'
        + '</span>'
        + '<span class="post-title">' + esc(p.title) + '</span>'
        + '<span class="post-foot">blog.naver.com/' + esc(blogId)
        + (when ? ' · ' + esc(when) : '')
        + ' · 발행 완료 <span class="go">열기 ↗</span></span>'
        + '<span class="post-expo' + (ex.pending ? ' is-pending' : '') + '">'
        + '<span class="k">노출 근거</span>' + esc(ex.note || '기록 없음') + '</span>'
        + '</a></li>';
    });
    if (!html) return;
    list.innerHTML = html;

    var blogName = $('.card-head h3 .at', card);
    if (blogName && data.blog_title) blogName.textContent = data.blog_title;

    var when = $('.expo-scale .when', card);
    if (when) {
      var checked = shortStamp(data.exposure_checked_at);
      when.textContent = checked ? checked + ' 확인' : '글별 확인값';
    }

    var today = Number(data.today_count) || 0;
    // 동기화 시각 이후 자정이 지나면 오늘 편수가 틀어지므로, 글 날짜로 한 번 더 센다.
    var now = new Date();
    var todayKey = now.getFullYear() + '-'
      + ('0' + (now.getMonth() + 1)).slice(-2) + '-'
      + ('0' + now.getDate()).slice(-2);
    var counted = 0;
    posts.forEach(function (p) { if (p && p.day === todayKey) counted++; });
    today = counted;

    var latest = data.latest || {};
    var latestLabel = '';
    if (latest.time) {
      // 오늘 글이 아직 없으면 시각만 보여주면 어제 글인지 알 수 없어 날짜도 붙인다.
      latestLabel = (latest.published && latest.published.slice(0, 10) === todayKey)
        ? ' · 최신 ' + latest.time
        : ' · 최신 ' + [latest.date, latest.time].filter(Boolean).join(' ');
    }
    var meta = $('.meta', card);
    if (meta) meta.textContent = '오늘 ' + today + '편' + latestLabel;

    var chipNum = $('#chipBlogCount');
    if (chipNum) chipNum.textContent = today + '편';
  }

  function init() {
    loadMembers();
    loadMessages();
    loadSettings();
    bind();
    initOffice();
    initStage();
    initInstall();
    renderTop();
    renderMentions();
    renderChat();
    updateComposerState();
    initBlogCard();
    var forced = '';
    try { forced = new URLSearchParams(location.search).get('view') || ''; } catch (e) {}
    var lastView = forced || readText('pikuri.team.view.v1');
    switchView(lastView === 'office' ? 'office' : 'team');

    if ('serviceWorker' in navigator && location.protocol === 'https:') {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('sw.js').catch(function () {});
      });
    }
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
