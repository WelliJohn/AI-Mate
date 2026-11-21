const assert = require('node:assert/strict')
const { loginAiMateAccount } = require('../out/main/services/ai-mate.js')
const { ModelClient } = require('../out/main/agent/model.js')

const serverUrl = process.env.AI_MATE_E2E_SERVER || 'http://127.0.0.1:8080'
const username = process.env.AI_MATE_E2E_USERNAME
const password = process.env.AI_MATE_E2E_PASSWORD

async function account(token) {
  const response = await fetch(new URL('/credit/account', serverUrl), { headers: { Authorization: `Bearer ${token}` } })
  const payload = await response.json()
  assert.equal(payload.code, 200)
  return payload.data
}

async function main() {
  assert.ok(username && password, 'Set AI_MATE_E2E_USERNAME and AI_MATE_E2E_PASSWORD to a disposable test account')
  const login = await loginAiMateAccount({ serverUrl, username, password }, {
    name: 'usage-e2e', baseURL: 'https://example.invalid/v1', model: '', hasApiKey: false,
    temperature: 0, maxTokens: 32,
  }, { serverUrl: '', username: '' })
  assert.ok(login.apiKey && login.cloud.apiKeyId && login.models.length)
  try {
    const selected = login.models.find((model) => model.inputPrice > 0 || model.outputPrice > 0) || login.models[0]
    const provider = { ...login.provider, model: selected.modelName, maxTokens: 32, temperature: 0 }
    const client = new ModelClient(provider, login.apiKey)
    const before = await account(login.token)
    const hookUsages = []
    const hooks = { onUsage: (usage) => hookUsages.push(usage) }
    const directClient = new ModelClient(provider, login.apiKey, hooks)
    const direct = await directClient.complete([{ role: 'user', content: '只回复：非流式积分联调成功' }])
    assert.ok(direct.content.trim())
    assert.equal(typeof direct.usage?.creditCost, 'number')
    assert.ok(direct.usage.invocationNo && direct.usage.freezeNo)

    const streamed = await client.complete([{ role: 'user', content: '只回复：流式积分联调成功' }], [], undefined, false, 120000, () => undefined)
    // Empty upstream output is retried by the orchestrator, but its settlement must still be retained.
    assert.equal(typeof streamed.usage?.creditCost, 'number')
    assert.ok(streamed.usage.invocationNo && streamed.usage.freezeNo)
    assert.equal(hookUsages.length, 1)
    assert.deepEqual(hookUsages[0], direct.usage)

    const after = await account(login.token)
    const expected = direct.usage.creditCost + streamed.usage.creditCost
    assert.equal(after.totalConsumed - before.totalConsumed, expected)
    console.log(`PASS: model=${selected.modelName}, non-stream=${direct.usage.creditCost}, stream=${streamed.usage.creditCost}, account consumed delta=${expected}`)
  } finally {
    if (login.cloud.apiKeyId) {
      await fetch(new URL(`/apikey/${login.cloud.apiKeyId}`, serverUrl), { method: 'DELETE', headers: { Authorization: `Bearer ${login.token}` } })
    }
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
