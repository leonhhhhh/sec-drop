import { seal } from './crypto.js';
import cfg from './config.js';

const $ = id => document.getElementById(id);
const REF_RE = /^[a-z0-9][a-z0-9_-]{0,63}\/[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const MAX_URL = 7800; // GitHub 新建 issue 的地址太长会被拒绝

// 读取链接片段（# 后面的部分不会发给 GitHub Pages 服务器），读完立即从地址栏抹掉，免得令牌留在历史记录里。
// 抹掉地址栏后存进 sessionStorage（只在这个标签页里、关闭即清除），这样刷新页面不会丢失链接信息。
const STASH = 'sec-drop-link';
let hash = location.hash.slice(1);
if (hash) sessionStorage.setItem(STASH, hash);
else hash = sessionStorage.getItem(STASH) || '';
const params = new URLSearchParams(hash);
const token = params.get('t') || '';
const ref = params.get('r') || '';
const desc = params.get('d') || '';
const expires = parseInt(params.get('e') || '0', 10);
if (location.hash) history.replaceState(null, '', location.pathname + location.search);

function left(ts) {
  const s = ts - Date.now() / 1000;
  if (s <= 0) return '已过期';
  if (s < 3600) return Math.max(1, Math.floor(s / 60)) + ' 分钟后到期';
  if (s < 172800) return Math.floor(s / 3600) + ' 小时后到期';
  return Math.floor(s / 86400) + ' 天后到期';
}

if (token) {
  $('mode-request').hidden = false;
  $('target').textContent = ref || '（由服务器决定）';
  if (desc) { $('desc-line').hidden = false; $('desc').textContent = desc; }
  if (expires) $('expires').textContent = left(expires) + '，只能提交一次。';
} else {
  $('mode-free').hidden = false;
}
$('keyid').textContent = cfg.keyId;
$('inbox').textContent = cfg.inbox;
$('owner').textContent = cfg.owner;
$('inbox2').textContent = cfg.inbox;

// ---------------- 一键投递：本设备保存一个只能访问信箱仓库的 GitHub 令牌 ----------------
const TOKEN_KEY = 'sec-drop-token';
const API = 'https://api.github.com/repos/' + cfg.inbox;
const repoName = cfg.inbox.split('/')[1];
$('pat-link').href = 'https://github.com/settings/personal-access-tokens/new?' + new URLSearchParams({
  name: 'sec 一键投递', description: '只用于向 ' + cfg.inbox + ' 投递加密密钥（Issues 读写）',
  target_name: cfg.owner, expires_in: '365', issues: 'write',
}).toString();

const savedToken = () => localStorage.getItem(TOKEN_KEY) || '';
function showOneClick() {
  const on = !!savedToken();
  $('oc-on').hidden = !on;
  $('oc-off').hidden = on;
  $('oc-badge').textContent = on ? '已开启' : '未开启';
  $('oc-badge').className = 'tag' + (on ? ' on' : '');
  $('submit').textContent = on ? '加密并投递（一键）' : '加密并投递';
}
showOneClick();

function gh(path, token, opts = {}) {
  return fetch(API + path, { ...opts, headers: { Accept: 'application/vnd.github+json',
    Authorization: 'Bearer ' + token, 'X-GitHub-Api-Version': '2022-11-28', ...(opts.headers || {}) } });
}

$('pat-save').addEventListener('click', async () => {
  const t = $('pat').value.trim();
  $('pat-error').hidden = true;
  if (!t) return;
  try {
    const r = await gh('', t);
    if (r.status === 401) throw new Error('令牌无效或已过期。');
    if (r.status === 404) throw new Error('这个令牌访问不到 ' + cfg.inbox + '：创建时 Repository access 要勾选 ' + repoName + '。');
    if (!r.ok) throw new Error('GitHub 返回 ' + r.status);
    const repo = await r.json();
    if (!repo.private) throw new Error(cfg.inbox + ' 不是私有仓库，拒绝启用。');
    const r2 = await gh('/issues?per_page=1', t);
    if (!r2.ok) throw new Error('这个令牌没有 Issues 权限：创建时 Permissions 里把 Issues 设为 Read and write。');
    localStorage.setItem(TOKEN_KEY, t);
    $('pat').value = '';
    showOneClick();
  } catch (err) {
    $('pat-error').textContent = err.message;
    $('pat-error').hidden = false;
  }
});
$('pat-clear').addEventListener('click', () => { localStorage.removeItem(TOKEN_KEY); showOneClick(); });

// 一键提交后等 sec-server 处理：issue 被删除 = 已入库；被关闭且写明失败 = 拒收。
async function waitStored(token, number) {
  const t0 = Date.now();
  while (Date.now() - t0 < 120000) {
    await new Promise(r => setTimeout(r, 4000));
    let r;
    try { r = await gh('/issues/' + number, token); } catch (_) { continue; }
    if (r.status === 404 || r.status === 410) {
      $('sent-title').textContent = '✓ 已入库';
      $('sent-title').className = 'ok';
      $('sent-msg').textContent = 'Mac Mini 已加密保存，投递记录已自动删除。可以关闭页面了。';
      return;
    }
    if (r.ok) {
      const is = await r.json();
      if (is.state === 'closed') {
        const first = (is.body || '').split('\n')[0];
        if (first.startsWith('sec-server 已处理')) {
          $('sent-title').textContent = '✓ 已入库';
          $('sent-title').className = 'ok';
          $('sent-msg').textContent = 'Mac Mini 已加密保存。';
        } else {
          $('sent-title').textContent = '✗ 没有入库';
          $('sent-title').className = 'error';
          $('sent-msg').textContent = first.replace(/^sec-server 处理失败：/, '');
        }
        return;
      }
    }
  }
  $('sent-title').textContent = '已投递，Mac Mini 暂时没有处理';
  $('sent-msg').textContent = '投递安全地放在信箱里（只有密文）。Mac Mini 在线后会自动入库，不用重新提交。';
}

function fail(msg) {
  $('error').textContent = msg;
  $('error').hidden = false;
}

$('form').addEventListener('submit', async (e) => {
  e.preventDefault();
  $('error').hidden = true;
  const single = $('value').value;
  const multi = $('value-multi').value;
  const value = single !== '' ? single : multi;
  if (!value) return fail('值为空。');
  const payload = { val: value };
  if (token) {
    if (expires && expires < Date.now() / 1000) return fail('这个链接已经过期，请重新生成。');
    payload.t = token;
    payload.r = ref;
  } else {
    const r = $('ref').value.trim();
    if (!r) return fail('“保存到”还没填：写上要保存的位置，例如 heygo/OPENAI_KEY（灰色字只是示例）。');
    if (!REF_RE.test(r)) return fail('“保存到”格式不对：要写成 scope/NAME，例如 heygo/OPENAI_KEY（scope 小写，NAME 用字母数字下划线）。');
    payload.r = r;
    payload.d = $('new-desc').value.trim();
  }
  $('submit').disabled = true;
  try {
    const envelope = await seal(cfg.publicKey, cfg.keyId, payload);
    const body = '这是一封 sec 加密投递，只有 Mac Mini 上的 sec-server 能解开。\n' +
      '直接点下方的 **Create**（提交）即可，sec-server 入库后会自动删除这个 issue。\n\n' + envelope;
    const title = 'sec drop ' + new Date().toISOString().slice(0, 16).replace('T', ' ');
    const url = 'https://github.com/' + cfg.inbox + '/issues/new?title=' + encodeURIComponent(title) +
      '&body=' + encodeURIComponent(body);
    const token = savedToken();
    if (token) {
      const r = await gh('/issues', token, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ title, body }) });
      if (r.status === 201) {
        const is = await r.json();
        $('value').value = '';
        $('value-multi').value = '';
        $('form').hidden = true;
        $('sent').hidden = false;
        sessionStorage.removeItem(STASH);
        $('sent-msg').textContent = '已提交到信箱，Mac Mini 大约半分钟内处理，这里会显示结果。';
        waitStored(token, is.number);
        return;
      }
      if (r.status === 401) localStorage.removeItem(TOKEN_KEY);
      showOneClick();
      $('submit').disabled = false;
      return fail('一键投递失败（GitHub 返回 ' + r.status + (r.status === 401 ? '，令牌已失效，已在本设备关闭一键投递' : '') + '）。再点一次会改用跳转 GitHub 的方式。');
    }
    if (url.length > MAX_URL) {
      $('submit').disabled = false;
      return fail('内容太长，GitHub 的地址放不下。请在 Mac 上用 sec set ... --clip 录入。');
    }
    $('value').value = '';
    $('value-multi').value = '';
    sessionStorage.removeItem(STASH);
    $('form').hidden = true;
    $('done').hidden = false;
    location.assign(url);
  } catch (err) {
    $('submit').disabled = false;
    fail('加密失败：' + err.message + '（浏览器太旧？请换 Safari / Chrome 最新版）');
  }
});
