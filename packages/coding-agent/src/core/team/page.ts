// Self-contained so the local team server works in a standalone pi binary, too.
export const teamPage = `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>团队观测台 · pi</title>
<style>
:root {
	--paper: #faf9f5; --ink: #23241f; --muted: #706f66; --line: #deddd4;
	--accent: #b9441b; --green: #217053; --gutter: clamp(20px, 4vw, 56px);
	--mono: ui-monospace, 'SFMono-Regular', Consolas, monospace;
	font: 15px/1.6 -apple-system, BlinkMacSystemFont, 'PingFang SC', 'Microsoft YaHei', sans-serif;
	background: var(--paper); color: var(--ink);
}
* { box-sizing: border-box }
body {
	margin: auto; max-width: 1320px; height: 100vh; height: 100dvh; min-height: 620px;
	padding: 0 var(--gutter); display: grid; grid-template: auto auto 1fr / minmax(0, 1fr);
}
button, input, textarea { font: inherit; color: inherit; background: none; border: 0; padding: 0; min-width: 0 }
button, summary { cursor: pointer }
button:disabled { cursor: default; opacity: .45 }
:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px }
[hidden] { display: none !important }
h1, h2, p, dl { margin: 0 }
h2 { font-size: 17px; letter-spacing: .03em }
small, time, dt, summary { font-size: 13px; color: var(--muted) }
time, .count { font: 12px var(--mono); color: var(--muted) }
.row { display: flex; align-items: center; gap: 10px }
header { height: 68px; justify-content: space-between; border-bottom: 1px solid var(--line); font-weight: 600 }
.brand { font: bold 29px/1 Georgia, serif; letter-spacing: -.07em }
.brand::after { content: '.'; color: var(--accent) }
#status, .state { font-size: 13px; color: var(--muted); white-space: nowrap }
#status::before, .state::before {
	content: ''; display: inline-block; width: 7px; height: 7px; margin: 0 7px 2px 0;
	background: currentColor; border-radius: 50%;
}
#status[data-status=active], [data-state=running] .state { color: var(--green) }
#status[data-status=offline], #error { color: var(--accent) }
[data-state=sleeping] .state { color: #625598 }
.mission { padding: 26px 0 30px; border-bottom: 1px solid var(--ink); justify-content: space-between }
.label { font-size: 12px; font-weight: 600; letter-spacing: .15em; color: var(--accent); margin-bottom: 6px }
h1 {
	font: 600 clamp(23px, 2.2vw, 32px)/1.5 Georgia, 'Songti SC', SimSun, serif;
	white-space: pre-wrap; overflow-wrap: anywhere; max-height: 4.5em; overflow: auto;
}
.mission svg { flex: none; width: 170px; height: 84px; margin-right: 2% }
main { display: grid; grid-template-columns: 29% minmax(0, 1fr); min-height: 0; padding: 26px 0 30px }
aside { border-right: 1px solid var(--line); padding-right: calc(var(--gutter) * .6); overflow: auto }
.heading { min-height: 36px; margin-bottom: 16px }
.member {
	width: 100%; padding: 13px 8px; text-align: left; gap: 14px; border-radius: 12px;
	transition: background .15s;
}
.member:hover, .member:focus-visible { background: #eeede6 }
.member span { min-width: 0 }
.member strong, .member small { display: block; white-space: nowrap; text-overflow: ellipsis; overflow: hidden }
.member small { margin-top: 2px }
.member .state { margin-left: auto }
[data-state=killed] { filter: grayscale(1); color: var(--muted) }
#archive { border-top: 1px solid var(--line); margin-top: 14px; padding-top: 14px }
summary { padding: 4px 0 }
/* The same little face identifies a member in both the roster and the log. */
.face {
	--tint: #f6a278; width: 2.8em; height: 2.8em; flex: none; position: relative;
	background: var(--tint); border-radius: 48% 48% 34% 34%; color: #2a2922;
}
.face::before {
	content: ''; position: absolute; top: 39%; left: 31%; height: 25%; width: 10%;
	background: currentColor; border-radius: 99px; box-shadow: .8em 0;
}
.face::after { content: ''; position: absolute; background: inherit; border-radius: 100%; width: 28%; height: 28%; top: -5%; left: 36% }
.face[data-look='1'] { --tint: #8fc8b8; border-radius: 28% }
.face[data-look='1']::after { width: 60%; left: 20%; border-radius: .2em; top: -10% }
.face[data-look='2'] { --tint: #b7b2ee; border-radius: 50% }
.face[data-look='2']::after { left: 7%; box-shadow: 1.61em 0 var(--tint) }
.face[data-look='3'] { --tint: #eac766; border-radius: 48% 30% 48% 30% }
.face[data-look='3']::after { left: 60%; top: -9%; transform: rotate(32deg); border-radius: 80% 10% }
.face[data-look='4'] { --tint: #95c1e2; border-radius: 50% 50% 20% 20% }
.face[data-look='4']::after { width: 40%; left: 30%; top: -8% }
.face[data-look='5'] { --tint: #e9abbf; border-radius: 32% 46% }
.face[data-look='5']::after { left: 12%; border-radius: 25% }
[data-state=sleeping] .face::before, [data-state=killed] .face::before { transform: scaleY(.21) }
@media (prefers-reduced-motion: no-preference) {
	[data-state=running] .face { animation: float 3s ease-in-out infinite }
	[data-state=running] .face::before, [data-state=idle] .face::before { animation: blink 5s infinite }
	.member:nth-child(even) .face, .member:nth-child(even) .face::before { animation-delay: -1.4s }
	@keyframes float { 50% { transform: translateY(-3px) rotate(4deg) } }
	@keyframes blink { 0%, 44%, 48%, 100% { transform: none } 46% { transform: scaleY(.1) } }
}
.board { display: flex; flex-direction: column; min-height: 0; padding-left: var(--gutter) }
.search {
	margin-left: auto; width: min(45%, 215px); padding: 5px 11px; gap: 8px;
	border: 1px solid var(--line); border-radius: 8px; color: var(--muted); font-size: 14px;
}
.search input { width: 100%; color: var(--ink) }
.search input:focus-visible, textarea:focus-visible { outline: none }
.search:focus-within, .compose:focus-within { border-color: var(--ink) }
#proposal { background: #f5efde; padding: 12px 16px; border-radius: 10px; max-height: 25%; overflow: auto; font-size: 14px }
#vote { color: #8d4b10; font-size: 13px }
#feed { flex: 1; min-height: 0; position: relative }
#log { height: 100%; overflow: auto; overscroll-behavior: contain; scrollbar-width: thin }
#empty { text-align: center; padding-top: 12vh; color: var(--muted) }
article { display: flex; gap: 14px; padding: 18px 10px 18px 0 }
article + article { border-top: 1px solid #e9e7df }
article .face, .initial { font-size: 11px; margin-top: 2px }
.initial {
	width: 2.8em; line-height: 2.8em; text-align: center; flex: none; align-self: flex-start;
	background: #e9e8e1; border-radius: 50%; color: var(--muted); font-weight: bold;
}
.human .initial, .send { background: var(--ink); color: white }
article > div { flex: 1; min-width: 0 }
article strong { font-size: 14px }
article .count { margin-left: auto }
article p, #question, dd { white-space: pre-wrap; overflow-wrap: anywhere }
article p { margin-top: 4px; line-height: 1.75 }
.system { color: #605f55; font-size: 14px }
mark { background: #faeadd; color: #9d3819; padding: 1px 3px; border-radius: 4px }
#latest {
	position: absolute; bottom: 12px; left: 50%; transform: translateX(-50%); color: white;
	background: var(--ink); padding: 6px 14px; border-radius: 24px; font-size: 13px;
}
form { padding-top: 12px; border-top: 1px solid var(--line) }
.compose { border: 1px solid #cccac0; border-radius: 13px; padding: 10px; background: #fff; gap: 6px }
textarea { resize: none; flex: 1; padding: 6px; line-height: 1.5; field-sizing: content; max-height: 7em }
.send { padding: 7px 17px; border-radius: 8px; font-size: 14px; font-weight: 500 }
.send:hover:not(:disabled), .send:focus-visible { background: var(--accent) }
#error, #hint { font-size: 13px; margin-top: 6px }
#hint { display: flex; justify-content: space-between; color: var(--muted) }
dialog { background: var(--paper); color: inherit; border: 0; border-radius: 18px; padding: 26px; width: min(410px, 92vw) }
dialog::backdrop { background: #191b1766 }
dialog .row { gap: 16px }
#close { margin-left: auto; width: 34px; line-height: 34px; font-size: 24px }
dl { display: grid; grid-template-columns: auto 1fr; gap: 12px 24px; border-top: 1px solid var(--line); padding: 20px 0; margin-top: 22px }
dd { margin: 0; font-size: 14px }
@media (max-width: 980px) {
	main { grid-template-columns: 245px minmax(0, 1fr) }
	.member { gap: 10px; padding-inline: 2px }
	.member .face { font-size: 13px }
	.board { padding-left: 24px }
}
@media (max-width: 740px) {
	:root { --gutter: 16px }
	header { height: 52px }
	.mission { padding: 14px 0 }
	.mission > div { min-width: 0 }
	.mission svg { display: none }
	h1 { font-size: 21px; max-height: 3em }
	main { display: flex; flex-direction: column; padding: 0 0 14px }
	aside { border: 0; padding: 12px 0; flex: none }
	.heading { margin-bottom: 4px; min-height: 0 }
	h2 { font-size: 15px }
	#roster { display: flex; overflow-x: auto; scrollbar-width: thin; padding-bottom: 4px }
	#members, #departed { display: flex }
	.member { width: 80px; flex-direction: column; padding: 12px 2px 2px; gap: 5px; text-align: center; font-size: 14px }
	.member span { max-width: 100% }
	.member small { display: none }
	.member .state { margin: -5px auto 0; font-size: 12px }
	#archive { border: 0; padding: 0; margin: 0 0 0 10px; align-self: center; flex: none }
	#archive[open] { display: flex; align-items: center }
	.board { padding: 12px 0 0; border-top: 1px solid var(--line); flex: 1 }
	article { padding: 14px 4px 14px 0; gap: 10px }
	article .face, .initial { font-size: 9px }
	#proposal { margin-top: 5px; padding: 7px 10px; max-height: 22% }
	input, textarea { font-size: 16px }
	textarea { max-height: 4em }
	.compose { padding: 6px }
	#hint span { display: none }
}
@media (max-width: 740px) and (max-height: 720px) {
	header { height: 44px }
	.mission { padding: 8px 0 }
	.label { display: none }
	aside { padding: 6px 0 }
	aside .heading { display: none }
	.board { padding-top: 6px }
	.member .face { font-size: 11px }
	#hint { font-size: 12px }
	#proposal { max-height: 24% }
}
</style>
</head>
<body>
<header class="row">
	<div class="row"><span class="brand">pi</span>团队观测台</div>
	<span id="status" role="status">连接中</span>
</header>
<section class="mission row">
	<div><div class="label">团队目标</div><h1 id="goal">正在同步…</h1></div>
	<svg viewBox="0 0 170 84" fill="none" aria-hidden="true">
		<g stroke="currentColor" stroke-width=".8" transform="rotate(-18 85 42)">
			<ellipse cx="85" cy="42" rx="84" ry="22"/>
			<ellipse cx="85" cy="42" rx="58" ry="35" stroke-dasharray="2 4"/>
			<circle cx="85" cy="42" r="32"/>
			<circle cx="27" cy="42" r="4" fill="currentColor"/>
			<circle cx="143" cy="58" r="6" fill="var(--accent)" stroke="none"/>
		</g>
		<circle cx="85" cy="42" r="11" fill="currentColor"/>
	</svg>
</section>
<main>
	<aside aria-label="团队成员">
		<div class="row heading"><h2>成员</h2><span class="count" id="size"></span></div>
		<div id="roster">
			<div id="members"></div>
			<details id="archive" hidden><summary id="archived"></summary><div id="departed"></div></details>
		</div>
	</aside>
	<section class="board">
		<div class="row heading">
			<h2>共享白板</h2><span class="count" id="count"></span>
			<label class="search row">
				<svg width="18" height="18" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
					<circle cx="8" cy="8" r="6"/><path d="m12 12 6 6"/>
				</svg>
				<input id="search" type="search" aria-label="搜索白板" placeholder="搜索白板">
			</label>
		</div>
		<section id="proposal" hidden><strong id="vote"></strong><p id="question"></p><small id="voters"></small></section>
		<div id="feed">
			<div id="log" role="log" tabindex="0" aria-label="白板记录"><p id="empty" hidden></p></div>
			<button id="latest" hidden>回到最新 ↓</button>
		</div>
		<form id="form">
			<div class="row compose">
				<textarea id="text" aria-label="发送到白板" aria-describedby="hint" placeholder="连接中" rows="1" maxlength="4000" disabled></textarea>
				<button class="send" id="send" type="submit" title="Enter 发送，Shift + Enter 换行" disabled>发送 ↑</button>
			</div>
			<p id="hint" hidden>消息会通知全员，@ 仅作提及。<span>Enter 发送 · Shift + Enter 换行</span></p>
			<p id="error" role="alert" hidden></p>
		</form>
	</section>
</main>
<dialog id="detail" aria-labelledby="name">
	<div class="row">
		<span class="face" aria-hidden="true"></span>
		<div><h2 id="name"></h2><span class="state" id="state"></span></div>
		<button id="close" aria-label="关闭">×</button>
	</div>
	<dl id="facts"></dl>
	<button id="mention" class="send"></button>
</dialog>
<script>
const $ = id => document.getElementById(id);
const states = { running: '工作中', idle: '空闲', sleeping: '休眠', killed: '已退出' };
const statuses = { active: '协作中', completed: '已完成', extinct: '无在场成员', terminated: '已终止', offline: '连接中断，正在重试' };
const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const roster = new Map();
const log = $('log'), detail = $('detail'), text = $('text');
let lastSeq = 0, matches = 0, query = '', sending = false;

function element(tag, className, content) {
	const node = document.createElement(tag);
	node.className = className;
	if (content !== undefined) node.textContent = content;
	return node;
}

function face(look) {
	const icon = element('span', 'face');
	icon.dataset.look = look;
	icon.setAttribute('aria-hidden', 'true');
	return icon;
}

function showMember(name) {
	const { member, look } = roster.get(name);
	detail.dataset.state = member.state;
	detail.querySelector('.face').dataset.look = look;
	$('name').textContent = name;
	$('state').textContent = states[member.state];
	const facts = $('facts');
	facts.replaceChildren();
	function fact(label, value) {
		facts.append(element('dt', '', label), element('dd', '', value));
	}
	if (member.activity) fact('动态', member.activity);
	if (member.wakeAt) fact('唤醒时间', new Date(member.wakeAt).toLocaleString('zh-CN'));
	fact('来源', member.parent ? '@' + member.parent : '初始成员');
	fact('子成员', member.children);
	fact('白板已读至', '#' + member.offset);
	$('mention').hidden = member.state === 'killed' || text.disabled || sending;
	$('mention').disabled = text.value.length - (text.selectionEnd - text.selectionStart) + name.length + 2 > text.maxLength;
	$('mention').textContent = '@' + name;
	if (!detail.open) detail.showModal();
}

$('close').onclick = () => detail.close();
$('mention').onclick = () => {
	detail.close();
	text.setRangeText($('mention').textContent + ' ', text.selectionStart, text.selectionEnd, 'end');
	text.focus();
	updateSend();
};

function updateRoster(members) {
	for (const member of members) {
		const { name, state, activity } = member;
		if (!roster.has(name)) {
			const look = roster.size % 6;
			const button = element('button', 'row member');
			const label = element('span', '');
			label.append(element('strong', '', name), element('small', ''));
			button.append(face(look), label, element('span', 'state'));
			button.onclick = () => showMember(name);
			roster.set(name, { look, button });
		}
		const item = roster.get(name);
		const { button } = item;
		const group = state === 'killed' ? $('departed') : $('members');
		if (button.parentNode !== group) group.append(button);
		if (item.member?.state !== state) {
			button.dataset.state = state;
			button.lastChild.textContent = states[state];
		}
		if (item.member?.activity !== activity) button.querySelector('small').textContent = activity || '';
		item.member = member;
	}
	$('size').textContent = $('members').childElementCount;
	const archived = $('departed').childElementCount;
	$('archive').hidden = !archived;
	$('archived').textContent = '已退出 · ' + archived;
	if (detail.open) showMember($('name').textContent);
}

function appendEntry({ seq, author, text, time }) {
	const row = element('article', author === 'Human' ? 'human' : author === 'System' ? 'system' : '');
	const authorInfo = roster.get(author);
	const icon = authorInfo ? face(authorInfo.look) : element('span', 'initial', author[0]);
	const body = element('div', '');
	const heading = element('div', 'row');
	const date = new Date(time);
	const timestamp = element('time', '', clock.format(date));
	timestamp.dateTime = date.toISOString();
	timestamp.title = date.toLocaleString('zh-CN');
	heading.append(element('strong', '', author), timestamp, element('span', 'count', '#' + seq));
	const message = element('p', '');
	for (const [index, part] of text.split(/(@[A-Za-z][A-Za-z0-9_-]*)/g).entries()) {
		message.append(index % 2 ? element('mark', '', part) : part);
	}
	body.append(heading, message);
	row.append(icon, body);
	row.hidden = query.length > 0 && !row.textContent.toLowerCase().includes(query);
	if (!row.hidden) matches++;
	log.append(row);
	lastSeq = seq;
}

function updateCount() {
	$('count').textContent = matches;
	$('empty').hidden = matches > 0;
	$('empty').textContent = query ? '没有匹配的记录' : '白板上还没有消息';
}

function atBottom() {
	return log.scrollHeight - log.scrollTop - log.clientHeight < 40;
}

function toBottom() {
	log.scrollTop = log.scrollHeight;
	$('latest').hidden = true;
}

new ResizeObserver(() => {
	if ($('latest').hidden || atBottom()) toBottom();
}).observe(log);
log.onscroll = () => { $('latest').hidden = atBottom(); };
$('latest').onclick = toBottom;
$('search').oninput = () => {
	query = $('search').value.trim().toLowerCase();
	matches = 0;
	for (const row of log.querySelectorAll('article')) {
		row.hidden = !row.textContent.toLowerCase().includes(query);
		if (!row.hidden) matches++;
	}
	updateCount();
	toBottom();
};

function updateSend() {
	$('send').disabled = text.disabled || sending || !text.value.trim();
}

function setStatus(status) {
	if ($('status').dataset.status === status) return;
	$('status').dataset.status = status;
	$('status').textContent = statuses[status];
	text.disabled = status !== 'active';
	$('hint').hidden = text.disabled;
	text.placeholder = text.disabled ? statuses[status] : '写消息，@ 提及成员';
	updateSend();
}

async function poll() {
	let more = false;
	try {
		const response = await fetch('state?after=' + lastSeq, { cache: 'no-store', signal: AbortSignal.timeout(15000) });
		if (!response.ok) throw new Error(response.statusText);
		const { goal, status, members, proposal, entries, latest } = await response.json();
		const follow = atBottom();
		setStatus(status);
		if ($('goal').textContent !== goal) $('goal').textContent = goal;
		updateRoster(members);
		$('proposal').hidden = !proposal;
		if (proposal) {
			const kind = proposal.kind === 'complete' ? '完成确认' : '决策提案';
			$('vote').textContent = kind + ' #' + proposal.id + ' · 第 ' + proposal.round + ' 轮 · ' + proposal.voted.length + '/' + proposal.total + ' 已投票';
			if ($('question').textContent !== proposal.text) $('question').textContent = proposal.text;
			$('voters').textContent = proposal.voted.join('、');
		}
		for (const entry of entries) appendEntry(entry);
		updateCount();
		if (follow) toBottom();
		more = entries.length && lastSeq < latest;
	} catch {
		setStatus('offline');
	}
	// Drain the backlog without overlapping requests or skipping a partial page.
	setTimeout(poll, more ? 0 : 1500);
}

text.oninput = updateSend;
text.onkeydown = event => {
	if (event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229) {
		event.preventDefault();
		$('form').requestSubmit();
	}
};
$('form').onsubmit = async event => {
	event.preventDefault();
	if ($('send').disabled) return;
	sending = true;
	text.readOnly = true;
	updateSend();
	$('error').hidden = true;
	try {
		const response = await fetch('message', {
			method: 'POST', headers: { 'Content-Type': 'application/json' },
			body: JSON.stringify({ text: text.value.trim() }), signal: AbortSignal.timeout(15000)
		});
		if (!response.ok) throw new Error('HTTP ' + response.status + ' ' + response.statusText);
		text.value = '';
		$('search').value = '';
		$('search').oninput();
	} catch (error) {
		$('error').textContent = '发送失败：' + error.message;
		$('error').hidden = false;
	} finally {
		sending = false;
		text.readOnly = false;
		updateSend();
		text.focus();
	}
};
poll();
</script>
</body>
</html>`;
