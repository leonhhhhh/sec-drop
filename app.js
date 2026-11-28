import { seal } from './crypto.js';
import cfg from './config.js';

const $ = id => document.getElementById(id);
const REF_RE = /^[a-z0-9][a-z0-9_-]{0,63}\/[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const MAX_URL = 7800; // GitHub 新建 issue 的地址太长会被拒绝

// 读取链接片段（# 后面的部分不会发给 GitHub Pages 服务器），读完立即从地址栏抹掉，免得令牌留在历史记录里。
const params = new URLSearchParams(location.hash.slice(1));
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
    if (!REF_RE.test(r)) return fail('请按 scope/NAME 填写，例如 heygo/OPENAI_KEY（scope 小写，NAME 用字母数字下划线）。');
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
    if (url.length > MAX_URL) {
      $('submit').disabled = false;
      return fail('内容太长，GitHub 的地址放不下。请在 Mac 上用 sec set ... --clip 录入。');
    }
    $('value').value = '';
    $('value-multi').value = '';
    $('form').hidden = true;
    $('done').hidden = false;
    location.assign(url);
  } catch (err) {
    $('submit').disabled = false;
    fail('加密失败：' + err.message + '（浏览器太旧？请换 Safari / Chrome 最新版）');
  }
});
