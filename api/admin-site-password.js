import { createClient } from '@supabase/supabase-js'
import { hashPassword, verifyPasswordHash } from '../server/passwordHash.js'
import { isSiteRequestAuthorized } from '../server/siteSession.js'

function supabaseConfig() {
  const url = process.env.VITE_SUPABASE_URL
  const publishableKey = process.env.VITE_SUPABASE_PUBLISHABLE_KEY
  const secretKey = process.env.SUPABASE_SECRET_KEY
  if (!url || !publishableKey || !secretKey) {
    throw new Error('Supabase server environment is not configured')
  }
  return { url, publishableKey, secretKey }
}

function bearerToken(request) {
  const header = String(request.headers?.authorization || '')
  return header.startsWith('Bearer ') ? header.slice(7) : ''
}

export default async function handler(request, response) {
  response.setHeader('Cache-Control', 'private, no-store')

  const reading = request.method === 'GET'
  if (!reading && request.method !== 'POST') {
    response.setHeader('Allow', 'GET, POST')
    return response.status(405).json({ error: 'Method not allowed' })
  }

  if (!isSiteRequestAuthorized(request)) {
    return response.status(401).json({ error: 'Требуется пароль сайта' })
  }

  const password = typeof request.body?.password === 'string'
    ? request.body.password
    : ''
  if (!reading && password.length < 4) {
    return response.status(400).json({ error: 'Пароль сайта должен содержать не менее 4 символов' })
  }

  try {
    const { url, publishableKey, secretKey } = supabaseConfig()
    const token = bearerToken(request)
    if (!token) return response.status(401).json({ error: 'Войдите для управления каналом' })

    const authClient = createClient(url, publishableKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const { data: authData, error: authError } = await authClient.auth.getUser(token)
    if (authError || !authData.user) {
      return response.status(401).json({ error: 'Сессия истекла' })
    }

    const adminClient = createClient(url, secretKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    })
    const { data: admin, error: adminError } = await adminClient
      .from('admin_users')
      .select('user_id')
      .eq('user_id', authData.user.id)
      .maybeSingle()

    if (adminError || !admin) {
      return response.status(403).json({ error: 'Нет доступа к управлению каналом' })
    }

    if (reading) {
      const { data, error } = await adminClient.rpc('read_site_password').maybeSingle()
      if (error) throw error
      if (!data || !verifyPasswordHash(data.password_value, data.password_hash)) {
        return response.status(409).json({ error: 'Для просмотра сначала задайте новый пароль сайта' })
      }
      return response.status(200).json({ password: data.password_value })
    }

    const { error: updateError } = await adminClient.rpc('set_site_password', {
      p_password: password,
      p_hash: hashPassword(password),
      p_admin: authData.user.id,
    })

    if (updateError) throw updateError
    return response.status(200).json({ ok: true })
  } catch {
    return response.status(500).json({ error: reading ? 'Не удалось получить пароль сайта' : 'Не удалось изменить пароль сайта' })
  }
}
