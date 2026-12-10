// Envío de correos transaccionales vía Resend (https://resend.com/docs/api-reference/emails/send-email).
// Sin RESEND_API_KEY no se manda nada (local, tests): se loguea y devuelve false.

const FROM = process.env.EMAIL_FROM || 'Kineq <no-responder@kineqpro.com>'

export const APP_URL = (process.env.APP_URL || 'https://app.kineqpro.com').replace(/\/$/, '')

type Correo = { to: string; subject: string; html: string; text: string }

export async function enviarCorreo(correo: Correo): Promise<boolean> {
  const apiKey = process.env.RESEND_API_KEY
  if (!apiKey) {
    console.warn(`[email] RESEND_API_KEY no configurada; no se envía "${correo.subject}"`)
    return false
  }
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: FROM, ...correo }),
    })
    if (!res.ok) {
      console.error(`[email] Resend respondió ${res.status}: ${await res.text()}`)
      return false
    }
    return true
  } catch (err) {
    console.error('[email] no se pudo enviar', err)
    return false
  }
}

const escapar = (s: string) =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

/** Plantilla con la marca Kineq: título, párrafos y un botón opcional. */
export function plantillaCorreo(opts: { titulo: string; parrafos: string[]; boton?: { texto: string; url: string }; pie?: string }): string {
  const parrafos = opts.parrafos
    .map((p) => `<p style="margin:0 0 16px;font-size:15px;line-height:1.55;color:#334155">${escapar(p)}</p>`)
    .join('')
  const boton = opts.boton
    ? `<p style="margin:8px 0 24px"><a href="${escapar(opts.boton.url)}" style="display:inline-block;background:#602de6;color:#ffffff;text-decoration:none;font-weight:600;font-size:15px;padding:12px 22px;border-radius:10px">${escapar(opts.boton.texto)}</a></p>`
    : ''
  const pie = opts.pie ? `<p style="margin:0;font-size:13px;line-height:1.5;color:#64748b">${escapar(opts.pie)}</p>` : ''
  return `<!DOCTYPE html><html lang="es"><body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f1f5f9;padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;padding:32px 28px">
<tr><td>
<p style="margin:0 0 24px;font-size:22px;font-weight:800;letter-spacing:-0.02em;color:#0f172a">Kineq</p>
<h1 style="margin:0 0 16px;font-size:20px;line-height:1.3;color:#0f172a">${escapar(opts.titulo)}</h1>
${parrafos}${boton}${pie}
</td></tr></table>
<p style="margin:16px 0 0;font-size:12px;color:#94a3b8">Kineq · Gestión para kinesiología · kineqpro.com</p>
</td></tr></table></body></html>`
}
