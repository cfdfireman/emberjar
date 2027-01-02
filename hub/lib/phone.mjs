// The services that bring a message to the person's phone: ntfy (docs.ntfy.sh/publish), Telegram (core.telegram.org/bots/api), Discord
// (docs.discord.com/developers/resources/webhook) and Gotify (gotify.net/docs/pushmsg). Each has settings of its own, so that the token of one never goes to another.
export const PHONE = { alertBy: 'ntfy', alertUrl: '', alertToken: '', telegramToken: '', telegramChat: '', discordHook: '', gotifyUrl: '', gotifyToken: '' }
export const PHONE_SECRETS = ['alertToken', 'telegramToken', 'discordHook', 'gotifyToken']

/** The server and the topic of an address, as ntfy wants them apart. */
export function placeOf(url) {
  let u = null; try { u = new URL(url) } catch { /* said below */ }
  const topic = u && /^https?:$/.test(u.protocol) && !u.username && !u.password && !u.search && !u.hash && /^\/([-\w]{1,64})\/?$/.exec(u.pathname)?.[1]
  if (!topic) throw new Error('The address must be that of an ntfy topic, such as https://ntfy.sh/ and a name of letters, digits, - and _ that nobody can guess.')
  return { root: `${u.origin}/`, topic }
}
/** The address of a Gotify server, which may lie in a folder. */
function gotifyOf(url) {
  let u = null; try { u = new URL(url) } catch { /* said below */ }
  if (!u || !/^https?:$/.test(u.protocol) || u.username || u.password || u.search || u.hash) throw new Error('The address of the Gotify server begins with http:// or https:// and has no password or question mark in it.')
  return `${u.origin}${u.pathname.replace(/\/+$/, '')}/message`
}
const HOOK = /^https:\/\/(?:(?:ptb|canary)\.)?discord(?:app)?\.com\/api\/(?:v\d{1,2}\/)?webhooks\/\d{5,25}\/[-\w]{20,120}$/

/** Throws where the settings can not be used, in words for the person. */
export function checkPhone(s) {
  if (!Object.hasOwn(SERVICES, s.alertBy) && s.alertBy !== '') throw new Error(`Messages can go through: ${Object.keys(SERVICES).join(', ')}.`)
  for (const k of ['alertUrl', 'gotifyUrl']) if (typeof s[k] !== 'string' || s[k].length > 500) throw new Error('The address for messages must be text.')
  if (s.alertUrl) placeOf(s.alertUrl)
  if (s.gotifyUrl) gotifyOf(s.gotifyUrl)
  for (const k of ['alertToken', 'gotifyToken']) if (typeof s[k] !== 'string' || !/^[\x21-\x7e]{0,200}$/.test(s[k])) throw new Error('The access token has signs in it that no token has.')
  if (typeof s.telegramToken !== 'string' || !/^(?:\d{5,20}:[-\w]{20,100})?$/.test(s.telegramToken)) throw new Error('That is no token of a Telegram bot. It is a number, a colon and a long row of letters, as BotFather gave it to you.')
  if (typeof s.telegramChat !== 'string' || !/^(?:-?\d{1,20}|@\w{4,40})?$/.test(s.telegramChat)) throw new Error('A chat of Telegram is a number, or the name of a channel that begins with @.')
  if (typeof s.discordHook !== 'string' || s.discordHook && !HOOK.test(s.discordHook)) throw new Error('That is no webhook of Discord. Its address begins with https://discord.com/api/webhooks/.')
}
/** Whether a service was chosen and has all it needs. */
export const isReady = s => Boolean(SERVICES[s.alertBy]?.needs.every(k => s[k]))
/** Something that is another one as soon as the service or what it needs was changed. */
export const keyOf = s => JSON.stringify([s.alertBy, ...(SERVICES[s.alertBy]?.all ?? []).map(k => s[k])])
/** What to do first, where nothing can be sent yet. */
export const lacks = s => SERVICES[s.alertBy]?.lacks ?? 'Choose a service for messages first.'
/** How many bytes the lines of a message may have: ntfy makes a file of one over 4096 bytes, and Discord refuses one over 2000 letters. */
export const roomOf = s => s.alertBy === 'discord' ? 1500 : 3500

/** What went wrong, in one plain sentence without a token, a topic or a chat. `isAsked`: the service wants fewer messages. */
export class Refused extends Error { constructor(said, isAsked = false) { super(said); this.isAsked = isAsked } }

const lines = m => [m.title, m.message, m.click].filter(Boolean).join('\n')
// What Discord would take for bold, a link or a name to call is only text here.
const plain = text => text.replace(/[\\*_~`|[\]<>#]/g, '\\$&')
const cut = (text, most) => { const all = [...text]; return all.length > most ? `${all.slice(0, most - 1).join('')}…` : text }

const SERVICES = {
  ntfy: {
    name: 'The ntfy server', all: ['alertUrl', 'alertToken'], needs: ['alertUrl'], lacks: 'Enter the address of an ntfy topic first.',
    ask: (s, m) => { const { root, topic } = placeOf(s.alertUrl); return { at: root, headers: s.alertToken && { authorization: `Bearer ${s.alertToken}` }, body: { topic, ...m } } },
    isTaken: said => said?.event === 'message',
    refusal: (status, said, s) => {
      if (status === 401) return s.alertToken ? 'The ntfy server refused the access token.' : 'This ntfy server wants an access token.'
      if (status === 403) return s.alertToken ? 'The access token does not allow messages to this topic.' : 'This topic takes no messages without an access token.'
      if (status === 404 || status === 405) return 'There is no ntfy server at this address.'
      if (said?.code === 40009 || said?.code === 40010) return 'This ntfy server does not allow a topic of this name.'
    },
  },
  telegram: {
    name: 'Telegram', all: ['telegramToken', 'telegramChat'], needs: ['telegramToken', 'telegramChat'], lacks: 'Enter the token of your Telegram bot and choose the chat first.',
    ask: (s, m) => ({ at: bot(s, 'sendMessage'), body: { chat_id: s.telegramChat, text: cut(lines(m), 4000), link_preview_options: { is_disabled: true } } }),
    isTaken: said => said?.ok === true,
    refusal: status => status === 401 || status === 404 ? 'Telegram does not know this bot. Its token may have been changed.'
      : status === 403 ? 'The bot may not write to this chat. Open the chat with it in Telegram and press Start.' : status === 400 ? 'Telegram does not know this chat. Press Find my chat and choose it again.' : undefined,
  },
  discord: {
    name: 'Discord', all: ['discordHook'], needs: ['discordHook'], lacks: 'Enter the address of a Discord webhook first.',
    // With wait it says whether the message was really written. Embeds are off, and nobody is called by name.
    ask: (s, m) => ({ at: `${s.discordHook}?wait=true`, body: { content: [`**${plain(m.title)}**`, cut(plain(m.message), 1600), m.click && `<${m.click}>`].filter(Boolean).join('\n'), allowed_mentions: { parse: [] }, flags: 4 } }),
    isTaken: said => typeof said?.id === 'string',
    refusal: status => [401, 403, 404].includes(status) ? 'Discord does not know this webhook any more. Make a new one.' : undefined,
  },
  gotify: {
    name: 'The Gotify server', all: ['gotifyUrl', 'gotifyToken'], needs: ['gotifyUrl', 'gotifyToken'], lacks: 'Enter the address of your Gotify server and a token first.',
    ask: (s, m) => ({ at: gotifyOf(s.gotifyUrl), headers: { 'x-gotify-key': s.gotifyToken }, body: { title: m.title, message: m.message, priority: m.priority >= 4 ? 8 : 5, ...(m.click && { extras: { 'client::notification': { click: { url: m.click } } } }) } }),
    isTaken: said => Number.isInteger(said?.id),
    refusal: status => status === 401 || status === 403 ? 'The Gotify server refused the token. It must be that of an app, not of a client.' : status === 404 || status === 405 ? 'There is no Gotify server at this address.' : undefined,
  },
}
const bot = (s, what) => `https://api.telegram.org/bot${s.telegramToken}/${what}`

function refusal(service, r, said, s) {
  const { name } = service
  if (r.status === 429) return new Refused(`${name} was asked too often and takes no more messages for now.`, true)
  if (r.status >= 300 && r.status < 400) return new Refused('This address leads on to another one. Enter that one instead.')
  return new Refused(service.refusal(r.status, said, s) ?? (r.status >= 500 ? `${name} has a problem of its own (${r.status}).` : `${name} did not take the message (${r.status}).`))
}
function unreached({ name }, e) {
  const code = String(e?.cause?.code ?? e?.code ?? ''), within = name.replace(/^The/, 'the')
  if (e?.name === 'TimeoutError') return new Refused(`${name} did not answer in time.`)
  if (/^(ENOTFOUND|EAI_AGAIN)$/.test(code)) return new Refused('No server of this name was found. The address may be wrong, or this server is not on the internet.')
  if (/CERT|TLS|SSL|SIGNATURE/.test(code)) return new Refused(`The certificate of ${within} can not be trusted.`)
  return new Refused(`${name} can not be reached.`)
}
async function call(service, s, { at, headers, body }, { fetch: f, signal }) {
  let r, said = null
  try {
    // A server that sends elsewhere would get the token taken there too.
    r = await f(at, { method: 'POST', redirect: 'manual', signal, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) })
    const text = await r.text(); try { said = JSON.parse(text) } catch { /* another kind of server, or something before it */ }
  } catch (e) { throw unreached(service, e) }
  if (!r.ok) throw refusal(service, r, said, s)
  return said
}

/** Sends one message: title, message, priority from 1 to 5, tags, and maybe an address to open. */
export async function deliver(s, message, net) {
  const service = SERVICES[s.alertBy], said = await call(service, s, service.ask(s, message), net)
  if (!service.isTaken(said)) throw new Refused(s.alertBy === 'ntfy' || s.alertBy === 'gotify' ? `There is a server at this address, but it does not answer as ${s.alertBy === 'ntfy' ? 'ntfy' : 'Gotify'} does.` : `${service.name} gave an answer that makes no sense.`)
}

/** Who wrote to the person's bot lately, newest first: the chats its messages can go to. */
export async function chatsOf(s, net) {
  if (!s.telegramToken) throw new Refused('Enter the token of your Telegram bot and save it first.')
  let said
  try { said = await call(SERVICES.telegram, s, { at: bot(s, 'getUpdates'), body: { allowed_updates: ['message', 'channel_post'] } }, net) }
  catch (e) { throw /\(409\)/.test(e.message) ? new Refused('Another program reads what is written to this bot. Make a bot for Emberjar alone.') : e }
  const found = new Map()
  for (const u of Array.isArray(said?.result) ? said.result.toReversed() : []) {
    const c = (u?.message ?? u?.channel_post)?.chat
    if (c && Number.isSafeInteger(c.id) && !found.has(c.id)) found.set(c.id, { id: String(c.id), name: cut(String(c.title ?? ([c.first_name, c.last_name].filter(Boolean).join(' ') || c.username || 'A chat')).replace(/[\p{C}\p{Z}]+/gu, ' '), 60) })
  }
  return [...found.values()].slice(0, 10)
}
