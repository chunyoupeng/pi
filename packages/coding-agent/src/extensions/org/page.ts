import { messageLimit } from "../../core/team/team.ts";

/** Offline shell. Team and worker content is fetched as data, never inserted into the HTML. */
export function orgPage(): string {
	return String.raw`<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>组织观测台 · pi</title>
<style>
:root {
	color-scheme: light;
	--paper: #f3f5f8; --card: #fff; --line: #e1e6ed; --ink: #192330; --muted: #59697c;
	--teal: #086d64; --mint: #e5f5f0; --violet: #7657a2; --amber: #915007; --sand: #fff4dd; --red: #b53635;
	--pad: clamp(16px, 2vw, 26px);
	font: 15px/1.6 system-ui, 'PingFang SC', 'Microsoft YaHei', sans-serif;
	color: var(--ink); background: var(--paper);
}
@media (prefers-color-scheme: dark) {
	:root {
		color-scheme: dark;
		--paper: #101419; --card: #181e25; --line: #303c48; --ink: #e2e9ee; --muted: #a1b2c4;
		--teal: #76dfce; --mint: #193c3b; --violet: #c7aff5; --amber: #ffc474; --sand: #402e16; --red: #ff9994;
	}
}
* { box-sizing: border-box; min-width: 0; overflow-wrap: anywhere; scrollbar-width: thin }
body { margin: auto; max-width: 1420px; padding: 0 var(--pad) 40px }
header, .row { display: flex; align-items: center; gap: 8px 12px; flex-wrap: wrap }
header { height: 74px }
.brand { font: bold 30px/1 Georgia, serif; letter-spacing: -.07em }
.brand::after { content: '.'; color: var(--teal) }
h1, h2, h3, p { margin: 0 }
h1, h2 { font-size: 17px }
h1 { border-left: 1px solid var(--line); padding-left: 12px }
h3 { font-size: 14px }
small, .meta, footer { color: var(--muted); font-size: 12px; font-variant-numeric: tabular-nums }
button, a { cursor: pointer; font: inherit; font-size: 13px; color: var(--teal); font-weight: 600; border: none; text-decoration: none }
button { padding: 5px 11px; background: var(--mint); border-radius: 9px }
button:disabled { cursor: default; opacity: .45 }
button:hover:not(:disabled), a:hover { text-decoration: underline; text-underline-offset: 3px }
:focus-visible { outline: 2px solid var(--teal); outline-offset: 3px }
.end { margin-left: auto }
.state { color: var(--muted); font-size: 12px; white-space: nowrap }
.state::before { content: ''; display: inline-block; background: currentColor; height: 7px; width: 7px; border-radius: 50%; margin: 0 6px 1px 0 }
.active, .running, .working { color: var(--teal) }
.waiting { color: var(--amber) }
.sleeping, .completed { color: var(--violet) }
.stalled, #error { color: var(--red) }
#secretary, article, dialog { background: var(--card); border: 1px solid var(--line); border-radius: 19px; padding: var(--pad); box-shadow: 0 6px 28px #1e394508 }
#secretary { background: radial-gradient(ellipse at top right, #2a726e, transparent 78%), #162e38; color: #fff; border: none; gap: 18px }
#secretary svg { width: 50px; color: #9de8d4 }
#secretary h2 { font-size: 22px }
#secretary p { color: #c4deda; font-size: 13px }
#totals { gap: 25px }
#totals span { color: #bde1dd; font-size: 12px }
#totals b { display: block; color: white; font: 600 23px/1.4 ui-monospace, monospace }
#queue { margin: 20px 0; padding: 16px var(--pad); background: var(--sand); border-radius: 16px }
#queue h2, #queue .meta { color: var(--amber) }
#queue button { color: var(--amber); background: var(--card) }
.question { margin-top: 12px; flex-wrap: nowrap; align-items: start }
.question div { flex: 1 }
.question button { flex: none }
#branches { margin: 24px 0 12px; gap: 9px }
#branches::before { content: ''; width: 13px; height: 17px; border: solid var(--muted); border-width: 0 0 2px 2px; border-bottom-left-radius: 6px; margin: -8px 1px 0 6px }
#teams { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 430px), 1fr)); align-items: start; gap: 20px }
article > .row h2 { flex: auto; font-size: 19px }
.text { white-space: pre-wrap; max-height: 10em; overflow: auto; font-size: 14px; margin: 4px 0 }
.goal { margin: 14px 0; font-weight: 500; max-height: 7em }
.vote { margin-top: 14px; padding: 11px 14px; border-radius: 12px; background: var(--mint) }
.vote strong { color: var(--teal); font-size: 13px }
.peer, .reports { border-top: 1px solid var(--line); margin-top: 15px; padding-top: 15px }
.peer .row { gap: 5px 9px }
.peer .meta { margin: 4px 0 0 }
.claim { font-size: 13px; color: var(--teal); margin-top: 6px }
.worker { margin: 10px 0 0 16px; padding: 10px 14px; border-left: 2px solid var(--violet); border-radius: 0 11px 11px 0; background: var(--paper) }
.worker strong { font-size: 13px }
.worker small { color: var(--violet); font-weight: 600 }
.reports .meta { margin-top: 12px }
footer { margin-top: 24px; text-align: center }
dialog { color: inherit; width: min(500px, 93vw) }
dialog::backdrop { background: #10192777 }
dialog .text { border-left: 2px solid var(--line); padding-left: 12px; margin-block: 12px }
textarea { width: 100%; padding: 10px; margin: 14px 0 6px; resize: vertical; font: inherit; color: inherit; background: var(--paper); border: 1px solid var(--line); border-radius: 12px }
form .row { margin-top: 14px; justify-content: end }
form button { padding: 8px 15px }
#send { color: var(--card); background: var(--teal) }
#error { font-size: 13px }
@media (max-width: 680px) {
	header { height: 60px }
	#secretary svg { display: none }
	#totals { width: 100%; justify-content: space-between; gap: 8px }
	#teams { gap: 14px }
	textarea { font-size: 16px }
}
</style>
</head>
<body>
<header><span class="brand">pi</span><h1>组织观测台</h1><span id="status" class="end state" role="status">连接中</span></header>
<main>
	<section id="secretary" class="row">
		<svg viewBox="0 0 48 48" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2">
			<rect x="14" y="2" width="20" height="15" rx="5" fill="#ffffff16"/><path d="M24 17v16M6 33v-8h36v8"/>
			<circle cx="6" cy="39" r="5"/><circle cx="24" cy="39" r="5"/><circle cx="42" cy="39" r="5"/>
		</svg>
		<div><h2>秘书 · 当前会话</h2><p>统筹各团队，不自动转发日常对话。</p></div>
		<div id="totals" class="row end"></div>
	</section>
	<section id="queue" hidden><h2 id="pending"></h2><div id="questions"></div></section>
	<h2 id="branches" class="row">协作团队</h2>
	<section id="teams"></section>
</main>
<footer>仅本机访问 · 链接可向团队发送指令，请勿分享。这里不展示私信正文、会话记录或工具输出。</footer>
<dialog id="composer" aria-labelledby="target">
	<form>
		<h2 id="target"></h2><p id="context" class="text" hidden></p>
		<textarea id="body" aria-label="公开消息" aria-describedby="hint" rows="5" placeholder="写下回复或下一步安排…" required autofocus></textarea>
		<small id="hint"></small><p id="error" role="alert"></p>
		<div class="row"><button type="button" id="cancel">取消</button><button id="send">公开发送</button></div>
	</form>
</dialog>
<script>
const $ = id => document.getElementById(id);
const labels = {
	active: '协作中', completed: '本轮完成', terminated: '已终止', waiting: '等待指示',
	running: '工作中', working: '执行中', idle: '待命', sleeping: '休眠中',
	stalled: '响应停滞', stopped: '已停止', killed: '已退出'
};
const clock = new Intl.DateTimeFormat('zh-CN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
const count = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 });
const dialog = $('composer'), body = $('body');
let destination, sending = false;

function node(tag, cls, text) {
	const el = document.createElement(tag);
	el.className = cls;
	if (text !== undefined) el.textContent = text;
	return el;
}
function state(key) { return node('span', 'state ' + key, labels[key]); }
function usage(u) {
	const tokens = (u.inputTokens ?? u.input) + (u.outputTokens ?? u.output);
	return u.turns + ' 轮 · ' + count.format(tokens) + ' tokens' + (u.cost ? ' · $' + u.cost.toFixed(4) : '');
}
function contact(group, member, question) {
	const button = node('button', 'end', question ? '回复' : member ? '@ 提醒' : '通知全员');
	const prefix = '@' + (member || 'all') + ' ';
	button.setAttribute('aria-label', group.name + ' · ' + button.textContent + ' ' + prefix + (question ? '#' + question.seq : ''));
	button.onclick = () => {
		destination = { id: group.id, prefix };
		$('target').textContent = group.name + ' · ' + prefix;
		$('context').hidden = !question;
		$('context').textContent = question?.text || '';
		$('hint').textContent = '将自动加上 ' + prefix + '并提醒对方。团队全员可读，消息中的其他 @ 也会触发提醒。' +
			(group.team.proposal ? '发送后将取消当前投票。' : '');
		$('error').textContent = body.value = '';
		body.maxLength = Math.max(0, ${messageLimit} - prefix.length);
		dialog.showModal();
	};
	return button;
}
function renderPeer(group, member) {
	const peer = node('section', 'peer');
	const row = node('div', 'row');
	row.append(node('strong', '', member.name), state(member.stalled ? 'stalled' : member.state));
	if (member.activity) row.append(node('small', '', member.activity));
	if (member.state !== 'killed') row.append(contact(group, member.name));
	const peerModel = member.model ? member.model + (member.thinkingLevel && member.thinkingLevel !== 'off' ? ':' + member.thinkingLevel : '') : '';
	peer.append(row, node('p', 'meta', [peerModel, usage(member.usage)].filter(Boolean).join(' · ')));
	for (const claim of group.team.claims) {
		if (claim.owner === member.name) peer.append(node('p', 'claim', '认领 · ' + claim.key + (claim.note ? ' — ' + claim.note : '')));
	}
	const agents = group.swarms.filter(worker => worker.owner === member.name);
	if (agents.length) peer.append(node('h3', 'meta', member.name + ' 的 Swarm · ' + agents.filter(a => a.state !== 'killed').length + ' 个 Agent'));
	for (const worker of agents) {
		const branch = node('div', 'worker'), heading = node('div', 'row');
		heading.append(node('small', '', 'Agent'), node('strong', '', worker.name), state(worker.state));
		if (worker.activity) heading.append(node('span', 'meta', worker.activity));
		const workerModel = worker.model ? worker.model + (worker.thinkingLevel && worker.thinkingLevel !== 'off' ? ':' + worker.thinkingLevel : '') : '';
		const reason = { error: '执行异常', max_turns: '达到轮次上限', aborted: '已中断' }[worker.lastStopReason];
		branch.append(heading, node('p', 'text', worker.brief), node('p', 'meta', [workerModel, reason, usage(worker.usage)].filter(Boolean).join(' · ')));
		peer.append(branch);
	}
	return peer;
}
function renderTeam(group) {
	const { team, name, url } = group;
	const card = node('article', '');
	const head = node('div', 'row');
	head.append(node('h2', '', name), state(team.status));
	if (team.status !== 'terminated') head.append(contact(group));
	if (/^http:\/\/127\.0\.0\.1:\d+\/[a-f0-9]+\/$/.test(url)) {
		const board = node('a', '', '打开白板 ↗');
		board.href = url;
		board.target = '_blank';
		board.rel = 'noopener noreferrer';
		board.setAttribute('aria-label', '打开白板 · ' + name);
		head.append(board);
	}
	const budget = team.usage.maxTurnsPerRound ? '/' + team.usage.maxTurnsPerRound : '';
	card.append(head, node('p', 'text goal', team.goal), node('p', 'meta',
		'成员本轮 ' + team.usage.roundTurns + budget + ' · 累计 ' + usage(team.usage)));
	const vote = team.proposal;
	if (vote) {
		const box = node('div', 'vote');
		const label = vote.kind === 'complete' ? '完成表决' : '决策表决';
		box.append(node('strong', '', label + ' · 第 ' + vote.round + ' 轮 · ' + vote.voted.length + '/' + vote.total + ' 已投票'),
			node('p', 'text', vote.text), node('small', '', '@' + vote.author + ' 发起' + (vote.deadlineAt ? ' · ' + clock.format(vote.deadlineAt) + ' 截止' : '')));
		card.append(box);
	}
	for (const member of team.members) card.append(renderPeer(group, member));
	const reports = node('section', 'reports');
	reports.append(node('h3', '', '最近公开消息'));
	for (const entry of team.entries.slice(-3).reverse()) {
		reports.append(node('p', 'meta', '#' + entry.seq + ' · ' + entry.author + ' · ' + clock.format(entry.time)), node('p', 'text', entry.text));
	}
	if (!team.entries.length) reports.append(node('small', '', '尚无公开消息'));
	card.append(reports);
	return card;
}
function render({ teams }) {
	const focus = document.querySelector('main :focus')?.getAttribute('aria-label');
	const members = teams.flatMap(g => g.team.members).filter(m => m.state !== 'killed');
	const workers = teams.flatMap(g => g.swarms);
	const questions = [];
	for (const group of teams) {
		if (group.team.status === 'terminated') continue;
		for (const q of group.questions) {
			const item = node('div', 'question row'), question = node('div', '');
			question.append(node('p', 'meta', group.name + ' · ' + q.author + ' · ' + clock.format(q.time)), node('p', 'text', q.text));
			item.append(question, contact(group, q.author, q));
			questions.push(item);
		}
	}
	$('queue').hidden = questions.length === 0;
	$('pending').textContent = '待回复 · ' + questions.length;
	$('questions').replaceChildren(...questions);
	$('totals').replaceChildren(...[
		['团队', teams.length], ['在场成员', members.length], ['Agent 执行中', workers.filter(w => w.state === 'working').length], ['待回复', questions.length]
	].map(([label, value]) => {
		const metric = node('span', '', label);
		metric.prepend(node('b', '', value));
		return metric;
	}));
	$('teams').replaceChildren(...teams.map(renderTeam));
	if (!teams.length) $('teams').append(node('p', 'meta', '尚无团队。回到 Pi 对话，告诉秘书要组建哪些团队。'));
	if (focus) {
		const control = [...document.querySelectorAll('main [aria-label]')].find(el => el.getAttribute('aria-label') === focus);
		control?.focus({ preventScroll: true });
	}
}

// Coalesce bursts without postponing every refresh while workers are active.
let connected = false, pending = false, loading = false, scheduled, retry;
function refresh() {
	clearTimeout(retry);
	if (loading) pending = true;
	else scheduled ??= setTimeout(load, 150);
}
async function load() {
	scheduled = undefined;
	loading = true;
	let failed = false;
	try {
		const response = await fetch('state', { signal: AbortSignal.timeout(10000) });
		if (!response.ok) throw new Error();
		render(await response.json());
		$('status').className = 'state active end';
		$('status').textContent = '已同步 · ' + clock.format(Date.now());
	} catch {
		$('status').className = 'state stalled end';
		$('status').textContent = '连接中断，正在重试';
		failed = true;
	} finally { loading = false; }
	if (pending) refresh();
	else if (!connected || failed) retry = setTimeout(load, 3000);
	pending = false;
}
if (typeof EventSource === 'function') {
	const events = new EventSource('events');
	events.addEventListener('update', () => { connected = true; refresh(); });
	events.onerror = () => { connected = false; refresh(); };
}
$('cancel').onclick = () => dialog.close();
dialog.oncancel = event => { if (sending) event.preventDefault(); };
dialog.querySelector('form').onsubmit = async event => {
	event.preventDefault();
	const text = body.value.trim();
	if (sending) return;
	if (!text) { $('error').textContent = '请输入消息。'; return; }
	if (/^(?:[!！]\s*)?\/(?:dm|team\s+only)(?:\s|$)/i.test(text)) {
		$('error').textContent = '这里仅支持公开消息，请到团队白板发送私信。';
		return;
	}
	sending = body.readOnly = $('cancel').disabled = $('send').disabled = true;
	try {
		const response = await fetch('message', {
			method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(15000),
			body: JSON.stringify({ id: destination.id, text: destination.prefix + text })
		});
		if (!response.ok) throw new Error();
		dialog.close();
		refresh();
	} catch {
		$('error').textContent = '发送失败，请检查连接、团队状态和 @ 的成员。';
	} finally {
		sending = body.readOnly = $('cancel').disabled = $('send').disabled = false;
	}
};
load();
</script>
</body>
</html>`;
}
