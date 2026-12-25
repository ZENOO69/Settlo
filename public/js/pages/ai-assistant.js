import { apiFetch, escapeHtml } from '../api.js';
import { initIcons } from '../ui.js';

export function initAiAssistant(navigate) {
  const fab = document.getElementById('ai-fab');
  const drawer = document.getElementById('ai-drawer');
  const closeBtn = document.getElementById('ai-close');
  const form = document.getElementById('ai-form');
  const input = document.getElementById('ai-input');
  const messagesEl = document.getElementById('ai-messages');

  if (!fab || !drawer || !form) return;

  const history = [];

  fab.addEventListener('click', () => {
    drawer.classList.remove('hidden');
    input?.focus();
    initIcons();
  });

  closeBtn?.addEventListener('click', () => drawer.classList.add('hidden'));

  function appendBubble(role, text, meta = '') {
    const div = document.createElement('div');
    div.className = role === 'user'
      ? 'ml-8 p-3 rounded-2xl bg-[#191919] text-[#FFF8F0] text-xs leading-relaxed'
      : 'mr-4 p-3 rounded-2xl bg-white border border-black/15 text-xs leading-relaxed space-y-1.5';

    // Safely convert internal relative links like /stays/foo into clickable SPA links
    const safe = escapeHtml(text).replace(/(\/(?:stays|mess|colleges|cities|blog|requests|build-my-life)(?:\/[a-zA-Z0-9_-]+)?)/g, '<a href="$1" data-nav class="underline font-bold text-[#F45D32]">$1</a>');
    div.innerHTML = `<div>${safe.replace(/\n/g, '<br>')}</div>${meta ? `<div class="text-[10px] text-[#174C3C] font-bold pt-1 border-t border-black/10">${escapeHtml(meta)}</div>` : ''}`;
    messagesEl.appendChild(div);
    messagesEl.scrollTop = messagesEl.scrollHeight;

    div.querySelectorAll('[data-nav]').forEach((a) => {
      a.addEventListener('click', (e) => {
        e.preventDefault();
        drawer.classList.add('hidden');
        navigate(a.getAttribute('href'));
      });
    });
  }

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const text = input.value.trim();
    if (!text) return;
    input.value = '';
    appendBubble('user', text);

    const loading = document.createElement('div');
    loading.className = 'skeleton h-12 w-3/4';
    messagesEl.appendChild(loading);
    messagesEl.scrollTop = messagesEl.scrollHeight;

    try {
      const res = await apiFetch('/api/ai/chat', { method: 'POST', body: { message: text, history } });
      loading.remove();
      const toolsMeta = res.toolCallsExecuted?.length
        ? `DB tools queried: ${res.toolCallsExecuted.map((t) => t.tool).join(', ')}`
        : '';
      appendBubble('assistant', res.reply, toolsMeta);
      history.push({ role: 'user', content: text }, { role: 'assistant', content: res.reply });
    } catch (err) {
      loading.remove();
      appendBubble('assistant', `Error: ${err.message}`);
    }
  });
}
