const assert = require('node:assert/strict')
const {
  loginAiMateAccount,
  registerAiMateAccount,
} = require('../out/main/services/ai-mate.js')

const serverUrl = process.env.AI_MATE_E2E_SERVER || 'http://127.0.0.1:18080'
const provider = () => ({
  name: 'test-provider', baseURL: 'https://example.invalid/v1', model: '',
  hasApiKey: false, temperature: 0.3, maxTokens: 4096,
})
const cloud = () => ({ serverUrl: '', username: '' })

async function api(path, token) {
  const response = await fetch(new URL(path, serverUrl), {
    headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
  })
  const payload = await response.json()
  assert.equal(payload.code, 200)
  return payload.data
}

async function main() {
  const username = `winreg${Date.now()}`
  const password = 'WinRegister123!'
  console.log('[1] Windows registration creates trial credits and enters with one API key')
  const first = await registerAiMateAccount({ serverUrl, username, password, nickName: 'Windows 注册用户' }, provider(), cloud())
  assert.equal(first.newUser, true)
  assert.equal(first.giftCredits, 800)
  assert.ok(first.token && first.apiKey)
  assert.equal(first.cloud.username, username)
  assert.equal(first.cloud.nickName, 'Windows 注册用户')
  const account = await api('/credit/account', first.token)
  assert.equal(account.balance, 800)
  const packages = await api('/credit/package/list', first.token)
  assert.equal(packages.length, 1)
  assert.equal(packages[0].sourceType, 'trial')
  assert.equal(packages[0].remainingAmount, 800)
  assert.ok(packages[0].expireTime)
  const keys = await api('/apikey/list', first.token)
  assert.equal(keys.length, 1)

  console.log('[2] Duplicate registration is rejected without another package')
  await assert.rejects(registerAiMateAccount({ serverUrl, username, password }, provider(), cloud()), /用户名已存在/)
  const afterDuplicate = await api('/credit/account', first.token)
  assert.equal(afterDuplicate.balance, 800)
  const afterPackages = await api('/credit/package/list', first.token)
  assert.equal(afterPackages.length, 1)

  console.log('[3] Existing account login reuses the encrypted API key')
  const savedProvider = { ...first.provider, hasApiKey: true, apiKeyEncrypted: 'encrypted-e2e-key' }
  const second = await loginAiMateAccount({ serverUrl, username, password }, savedProvider, first.cloud)
  assert.equal(second.apiKey, undefined)
  assert.equal(second.newUser, undefined)
  assert.equal(second.provider.apiKeyEncrypted, 'encrypted-e2e-key')
  assert.equal(second.cloud.apiKeyId, first.cloud.apiKeyId)
  const secondKeys = await api('/apikey/list', second.token)
  assert.equal(secondKeys.length, 1)
  const secondAccount = await api('/credit/account', second.token)
  assert.equal(secondAccount.balance, 800)

  console.log('[4] Wrong password is rejected by the real server')
  await assert.rejects(loginAiMateAccount({ serverUrl, username, password: 'Wrong123!' }, provider(), cloud()), /用户名或密码错误/)
  console.log('PASS: real Windows registration, auto-login, API key reuse and duplicate/wrong-password handling')
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
