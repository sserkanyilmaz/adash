// Habit tracker: tap a day to mark it. Saved in this card's own state.
const days = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
const habits = ['Run', 'Read', 'No sugar'];
const app = document.getElementById('app');
let st = await adash.state.get();
st.done ??= {};
app.style.cssText = 'padding:14px 16px;font:500 14px -apple-system,system-ui,sans-serif;color:var(--fg)';
function render() {
  const streak = habits.map((h) => days.filter((_, i) => st.done[h + i]).length);
  app.innerHTML =
    '<div style="display:grid;grid-template-columns:76px repeat(7,1fr);gap:8px;align-items:center">' +
    '<span></span>' + days.map((d) => `<span style="text-align:center;color:var(--fg-2);font-size:12px">${d}</span>`).join('') +
    habits.map((h, r) => `<span>${h}</span>` + days.map((_, i) =>
      `<button data-k="${h + i}" style="aspect-ratio:1;border:0;border-radius:50%;cursor:pointer;background:${st.done[h + i] ? 'var(--accent)' : 'var(--fill)'}"></button>`).join('')).join('') +
    '</div>' +
    `<div style="margin-top:14px;color:var(--fg-2);font-size:13px">${streak.reduce((a, b) => a + b, 0)} of 21 this week</div>`;
}
app.addEventListener('click', (e) => {
  const k = e.target?.dataset?.k;
  if (!k) return;
  st.done[k] = !st.done[k];
  adash.state.set(st);
  render();
});
render();
