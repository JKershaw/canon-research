// Writing: the words of a page as plain text, and what isn't saved yet.
import { plainView, stillHere, S, can, pageOf, titleOf, lineOf, show, close, goTo, load, say, wrong, press, agree, back, margin } from './window.js'
import { ask, act, link } from './api.js'
import { editLine, savedPage, cancelPage } from './plain.js'
import { h, add, changed, difference, merge, sha, upper, many } from './help.js'

const KEY = 'canon-drafts ' + location.pathname
// { page: { text, base, sent, fits, title } }. `base` is the text that somebody began with, `sent` is when the app had it.
let mine = {}; try { mine = JSON.parse(localStorage.getItem(KEY)) || {} } catch {}
const put = () => { try { localStorage.setItem(KEY, JSON.stringify(mine)) } catch {} }
const unix = s => s.replace(/\r\n/g, '\n')

export function draftOf(page) {
  const p = pageOf(page), m = mine[page], theirs = typeof p?.draft === 'string' ? p.draft : null
  if (m && p && m.sent && Date.now() - m.sent > 3000) { // the app has it, and another window may have gone on with it
    if (theirs == null) { delete mine[page]; put(); return null }
    if (unix(theirs) !== m.text) { m.text = unix(theirs); put() }
  }
  if (mine[page]) return mine[page]
  return theirs != null && p ? { text: unix(theirs), base: unix(p.text) } : null
}
export function drafts() {
  if (!S.project) return []
  const ids = new Set([...Object.keys(mine).filter(id => pageOf(id) || mine[id].base == null), ...S.project.pages.filter(p => p.draft != null).map(p => p.id)])
  return [...ids].map(page => ({ page, d: draftOf(page) })).filter(x => x.d && x.d.text !== (x.d.base ?? ''))
}
let timer = {}
export function keep(page, d) { // on this computer at once, and in the app a moment later
  mine[page] = { ...d, sent: 0 }; put(); clearTimeout(timer[page])
  timer[page] = setTimeout(() => send(page), 600)
}
async function send(page) { const d = mine[page], text = d?.text; if (!d) return; try { await act('draft', { page, text }); if (mine[page]?.text === text) { mine[page].sent = Date.now(); put() } } catch (e) { if (e.code !== 'gone' && e.code !== 'out') wrong(e) } }
export const fitting = () => { for (const p in mine) if (!mine[p].sent) send(p) }
export async function drop(page) { clearTimeout(timer[page]); delete mine[page]; put(); const p = pageOf(page); if (p) delete p.draft; try { await act('draft', { page, text: null }) } catch (e) { if (e.code !== 'not_found') throw e } }

function insert(text, sentence, rows) { // after the lines that it is about, or after the last point of the page
  const all = text.split('\n'), point = r => /^(\s*)([-*]|\d+\.)\s+/.exec(all[r] || '')
  let r = rows.length ? Math.max(...rows) - 1 : -1
  if (r < 0) for (let i = 0; i < all.length; i++) if (point(i)) r = i
  if (r < 0) { r = all.length - 1; while (r > 0 && (!all[r].trim() || /^Made (only )?with/.test(all[r]))) r-- }
  const p = point(r); let end = r + 1
  while (end < all.length && all[end].trim() && !point(end) && !/^(#|\||>|```)/.test(all[end])) end++
  if (p) { const sign = /\d/.test(p[2]) ? parseInt(p[2]) + 1 + '.' : p[2]; all.splice(end, 0, `${p[1]}${sign} ${sentence}`); return { text: all.join('\n'), row: end + 1 } }
  all.splice(end, 0, '', sentence); return { text: all.join('\n'), row: end + 2 }
}
export function openEdit(page, { line, sentence, after = [], title, fits, row = null } = {}) {
  if (!can()) return
  const p = pageOf(page); let d = draftOf(page)
  if (plainView() && line != null && !sentence && !d && editLine(page, line)) return
  if (!d) d = { text: p ? unix(p.text) : `# ${title || titleOf(page)}\n\n`, base: p ? unix(p.text) : null }
  if (line != null) { const l = lineOf(page, line); row = l?.row; if (row && d.text !== d.base) { const w = (d.base || '').split('\n')[row - 1], i = d.text.split('\n').indexOf(w); if (i >= 0) row = i + 1 } }
  if (sentence) {
    const rows = d.text === d.base ? after.map(n => lineOf(page, n)?.row).filter(Boolean) : after.map(n => d.text.split('\n').indexOf((d.base || '').split('\n')[(lineOf(page, n)?.row || 0) - 1]) + 1).filter(Boolean)
    const got = insert(d.text, sentence, rows); d = { ...d, text: got.text, fits: fits && d.text === d.base ? true : undefined }; row = got.row; keep(page, d)
  }
  show('edit', { page, row, isNew: !p, ...(!p && { title: title || mine[page]?.title }) })
}

export const editView = {
  title: a => pageOf(a?.page) ? 'Changing ' + titleOf(a.page) : 'A new page', shape: 'edit', names: [],
  render({ page, row, isNew, title }, body) {
    const p = pageOf(page), d = draftOf(page) || { text: p ? unix(p.text) : `# ${title || titleOf(page)}\n\n`, base: p ? unix(p.text) : null, ...(title && { title }) }
    if (!can()) return h('p', 'This can’t be changed here.')
    let fits = d.fits
    body.dataset.dirty = ''
    const inPlain = plainView(), ta = h('textarea.words' + (inPlain ? '.ta' : ''), { 'aria-label': 'The words of the page', spellcheck: 'true', autofocus: true, value: d.text })
    const what = h('div.what'), choice = h('div'), clash = h('div'), state = h('p.soft', { role: 'status' })
    const save = h('button.btn.main', { press: press(() => go()) }, 'Save')
    const untrue = list => list.some(c => c.row && p?.lines?.some(l => l.row === c.row && lineOf(page, l.number)?.answer === false && lineOf(page, l.number)?.accepted == null))
    function look() {
      const list = changed(d.base ?? '', ta.value), ask = d.base != null && list.length && (untrue(list) || d.fits)
      what.replaceChildren(...(list.length ? [h('h3', `${upper(many(list.length, 'line'))} ${list.length === 1 ? 'is' : 'are'} different`), ...list.slice(0, 40).map(difference)] : [h('p.soft', isNew ? 'The page is there once it has been saved.' : 'Nothing is different yet.')]))
      save.disabled = !list.length
      if (!ask) choice.replaceChildren()
      else if (!choice.firstChild) choice.replaceChildren(h('fieldset', h('legend', 'What do the new words say?'), ...[[true, 'What the software does already. It only has to be checked.'], [false, 'What it should do. It has to be built again.']].map(([v, t]) => h('label.pick', h('input', { type: 'radio', name: 'fits', checked: fits === v, on: { change: () => { fits = v; mine[page] && (mine[page].fits = v, put()) } } }), t))))
      return { list, ask }
    }
    async function go() { // pressed twice, it is saved once
      if (editView.now?.saving) return
      const now = editView.now; if (now) now.saving = true
      try { return await saveIt() } finally { if (now) now.saving = false }
    }
    async function saveIt() {
      const here = stillHere()
      const { ask: needs } = look(), text = ta.value
      if (needs && fits == null) { choice.scrollIntoView({ block: 'nearest' }); choice.querySelector('input').focus(); state.textContent = 'Say first what the new words say.'; return }
      const back = pageOf(page)?.text?.includes('\r\n') ? text.replace(/\n/g, '\r\n') : text
      const was = d.raw ?? (d.base != null ? (pageOf(page) && unix(pageOf(page).text) === d.base ? pageOf(page).text : d.base) : null)
      try { await act('save', { page, text: back, ...(was != null && { was: await sha(was) }), ...(needs && fits && { fits: true }) }) } catch (e) { if (e.code !== 'changed') throw e; return both(e) }
      clearTimeout(timer[page]); delete mine[page]; put(); const q = pageOf(page); if (q) delete q.draft
      act('draft', { page, text: null }).catch(() => {})
      delete body.dataset.dirty
      await load().catch(() => {}); if (inPlain && !isNew) return savedPage(page, changed(d.base ?? '', text))
      if (here()) goTo(S.page === page && !isNew ? S.at : page); say(isNew ? 'The page is there now.' : 'Saved.')
    }
    function both(e) { // somebody else has changed it, and neither version is lost
      const theirs = unix(String(e.text ?? pageOf(page)?.text ?? '')), together = merge(d.base ?? '', ta.value, theirs)
      const take = (text, save) => { d.base = theirs; d.raw = String(e.text ?? theirs); d.text = ta.value = text; keep(page, d); clash.replaceChildren(); look(); if (save) return saveIt() }
      clash.replaceChildren(h('div.clash', { role: 'alert' }, h('p.say', 'Somebody else has changed this page in the meantime.'), h('p', 'Neither version is lost. This is what they changed:'), changed(d.base ?? '', theirs).slice(0, 12).map(difference),
        h('div.row', together != null && h('button.btn.main', { press: press(() => take(together, true)) }, 'Save both together'), h('button.btn' + (together == null ? '.main' : ''), { press: press(() => take(ta.value, true)) }, 'Save mine'), h('button.btn', { press: press(async () => { await drop(page); delete body.dataset.dirty; await load(); goTo(S.page === page ? S.at : page) }) }, 'Keep theirs')),
        h('p.soft', '“Save mine” replaces theirs, which stays under “As it was”. “Keep theirs” throws yours away.')))
      clash.scrollIntoView({ block: 'nearest' }); clash.querySelector('button').focus()
    }
    ta.addEventListener('input', () => { d.text = ta.value; if (d.text === d.base) { drop(page).catch(() => {}); state.textContent = '' } else { keep(page, d); state.textContent = 'Not saved yet. It is kept, also when the window is closed.' } look() })
    ta.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && (e.key === 's' || e.key === 'Enter')) { e.preventDefault(); save.click() } })
    look(); if (d.text !== (d.base ?? '')) state.textContent = 'Not saved yet. It is kept, also when the window is closed.'
    editView.now = { page, save: () => go(), words: () => ({ text: ta.value, base: d.base }) }
    if (inPlain) {
      const begin = () => { if (!ta.isConnected) return; const box = document.getElementById('plain'), all = ta.value, from = row > 1 ? all.split('\n').slice(0, row - 1).join('\n').length + 1 : 0; ta.style.height = '0'; ta.value = all.slice(0, from); const y = ta.scrollHeight; ta.value = all; ta.style.height = ta.scrollHeight + 3 + 'px'; ta.setSelectionRange(from, from); ta.focus({ preventScroll: true }); box.scrollTop = from ? box.scrollTop + ta.getBoundingClientRect().top - box.getBoundingClientRect().top + y - 140 : 0 }
      document.getElementById('plain').addEventListener('filled', begin, { once: true })
    } else if (row) setTimeout(() => { const all = ta.value, from = all.split('\n').slice(0, row - 1).join('\n').length + (row > 1 ? 1 : 0), to = all.indexOf('\n', from); ta.value = all.slice(0, from); ta.style.cssText = 'flex:none;height:0;min-height:0'; const y = ta.scrollHeight; ta.style.cssText = ''; ta.value = all; ta.setSelectionRange(from, to < 0 ? all.length : to); ta.scrollTop = Math.max(0, y - ta.clientHeight * .4) }, 30)
    const more = p && page !== S.project.first
    return h('div.editor', inPlain && h('div.tools', h('span.crumbs'), h('button.btn', { press: () => cancelPage() }, 'Cancel'), h('button.btn.main', { press: press(() => go()) }, 'Save')), inPlain && h('p.soft', 'A line that begins with “-” can be tried. “##” makes a heading.'), clash, ta, h('div.under', h('div.row', save, h('button.btn', { press: back }, 'Look at the page'), h('button.link.quit', { press: press(async () => { if (d.text !== d.base && !await agree({ title: 'Throw away what you wrote?', says: ['The page stays as it was.'], yes: 'Throw it away', no: 'Keep it' })) return; await drop(page); delete body.dataset.dirty; close(); margin() }) }, 'Don’t change it'), more && h('button.link', { press: () => show('move', { page }) }, 'Rename or move'), more && h('button.link', { press: () => show('remove', { page }) }, 'Throw the page away')), state, choice, what))
  },
}

const slug = s => s.trim().toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '')
const touchedPages = l => l?.length ? [h('p', `The links on ${l.length === 1 ? 'this page' : 'these pages'} are changed too:`), h('ul', l.map(x => h('li', titleOf(x))))] : h('p', 'No other page leads to it.')
export const moveView = {
  title: a => 'Rename or move ' + titleOf(a.page), names: [],
  async render({ page }, body) {
    const p = pageOf(page), folder = page.includes('/') ? page.slice(0, page.lastIndexOf('/')) + '.md' : '', name = h('input', { value: p.title, autofocus: true, autocomplete: 'off' })
    const inside = h('select', h('option', { value: '' }, 'none: it lies beside the others'), S.project.pages.filter(q => q.id !== page && !q.id.startsWith(page.slice(0, -3) + '/')).map(q => h('option', { value: q.id }, titleOf(q.id)))); inside.value = pageOf(folder) ? folder : ''
    const out = h('div'), to = () => (name.value.trim() === p.title && inside.value === (pageOf(folder) ? folder : '') ? page : (inside.value ? inside.value.slice(0, -3) + '/' : pageOf(folder) || !folder ? '' : folder.slice(0, -3) + '/') + (name.value.trim() === p.title ? page.replace(/^.*\//, '') : slug(name.value) + '.md'))
    const dirty = () => { body.dataset.dirty = ''; out.replaceChildren() }; name.oninput = inside.onchange = dirty
    const first = press(async () => {
      const id = to(); if (!slug(name.value)) return name.focus()
      if (id !== page && pageOf(id)) return out.replaceChildren(h('p.bad', 'There is a page with this name there already. Choose another name.'))
      if (id === page) return out.replaceChildren(h('p', 'That is how it is already.'))
      const r = await act('move', { page, to: id, try: true })
      out.replaceChildren(h('p', 'It will be ', h('code', id), '.'), ...[touchedPages(r?.changed)].flat(), h('button.btn.main', { press: press(async () => {
        await act('move', { page, to: id }); await load(); const q = pageOf(id)
        if (q && name.value.trim() !== p.title && /^#\s/m.test(q.text)) await act('save', { page: id, text: q.text.replace(/^#\s+.*$/m, () => '# ' + name.value.trim()), was: await sha(q.text) })
        await load(); goTo(id); say(`It is called ${name.value.trim()} now.`, r?.changed?.length ? `${upper(many(r.changed.length, 'page'))} ${r.changed.length === 1 ? 'leads' : 'lead'} there: ${r.changed.map(titleOf).join(', ')}.` : '')
      }) }, 'Do it'))
    })
    return [h('label', 'Its name', name), h('label', 'It belongs to', inside), h('button.btn', { press: first }, 'See what would change'), out]
  },
}
export const removeView = {
  title: a => `Throw ${titleOf(a.page)} away`, names: [],
  async render({ page }) {
    const r = await act('remove', { page, try: true }), kids = S.project.pages.filter(q => q.parent === page)
    return [h('p', 'The page goes, with everything that is written on it. Its earlier versions are kept.'), kids.length ? h('p', `These pages belong to it: ${kids.map(k => k.title).join(', ')}.`) : null, touchedPages(r?.changed),
      h('div.row', h('button.btn.main', { press: press(async () => { const up = pageOf(page)?.parent, name = titleOf(page); await act('remove', { page }); delete mine[page]; put(); await load(); goTo(up && up !== S.project.first ? up : ''); say(`${name} was thrown away.`, r?.changed?.length ? `The links were changed on: ${r.changed.map(titleOf).join(', ')}.` : '') }) }, 'Throw it away'), h('button.btn', { press: back }, 'Keep it'))]
  },
}
