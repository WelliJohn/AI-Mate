import { useState } from 'react'
import {
  ArrowRight,
  BarChart3,
  Check,
  CircleAlert,
  Eye,
  EyeOff,
  Files,
  FileText,
  LoaderCircle,
  LockKeyhole,
  ShieldCheck,
  Sparkles,
  UserPlus,
  UserRound,
  UsersRound,
} from 'lucide-react'
import type { AiMateCloudResult, AppSettings } from '@shared/types'
import { Logo } from '../components/ui'

interface Props {
  settings: AppSettings
  onLogin: (result: AiMateCloudResult) => Promise<void>
  initialMode?: 'login' | 'register'
}

const capabilities = [
  { icon: FileText, title: '智能文档创作', description: '周报、方案、Word 与 PPT，从一句需求到可用成果。', color: 'violet' },
  { icon: BarChart3, title: '数据分析与洞察', description: '读懂表格和业务数据，发现趋势、异常与机会。', color: 'blue' },
  { icon: Files, title: '资料理解与问答', description: '阅读文档和图片，快速总结、翻译并提炼重点。', color: 'amber' },
  { icon: UsersRound, title: '团队协作与自动化', description: '多角色协同处理复杂任务，定时执行并推送结果。', color: 'mint' },
]

export default function LoginPage({ settings, onLogin, initialMode = 'login' }: Props) {
  const [mode, setMode] = useState<'login' | 'register'>(initialMode)
  const [username, setUsername] = useState(settings.cloud.username || '')
  const [nickName, setNickName] = useState('')
  const [password, setPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const registering = mode === 'register'

  const switchMode = () => {
    setMode(registering ? 'login' : 'register')
    setPassword('')
    setConfirmation('')
    setError('')
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (!username.trim() || !password) {
      setError('请输入账号和密码')
      return
    }
    if (registering && password !== confirmation) {
      setError('两次输入的密码不一致')
      return
    }
    setBusy(true)
    setError('')
    try {
      const result = registering
        ? await window.desktop.registerAiMate({ username: username.trim(), password, nickName: nickName.trim() })
        : await window.desktop.loginAiMate({ username: username.trim(), password })
      setPassword('')
      setConfirmation('')
      await onLogin(result)
    } catch (cause) {
      setError(String(cause).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '').replace(/^Error: /, ''))
    } finally {
      setBusy(false)
    }
  }

  return <main className="login-page">
    <section className="login-showcase" aria-label="AI Mate 产品介绍">
      <div className="login-glow login-glow-one" />
      <div className="login-glow login-glow-two" />
      <div className="login-showcase-inner">
        <Logo />
        <div className="login-hero-copy">
          <span className="login-product-pill"><Sparkles size={14} />你的全能 AI 办公伙伴</span>
          <h1>不止回答问题，<br /><em>更能交付工作成果。</em></h1>
          <p>资料阅读、内容创作、数据分析与团队协作，都在同一个工作空间。把目标交给 AI Mate，让每项工作更进一步。</p>
        </div>
        <div className="login-feature-grid">
          {capabilities.map((capability) => {
            const Icon = capability.icon
            return <article className="login-feature-card" key={capability.title}>
              <span className={`login-feature-icon ${capability.color}`}><Icon size={20} /></span>
              <div><h2>{capability.title}</h2><p>{capability.description}</p></div>
            </article>
          })}
        </div>
        <div className="login-proof" aria-label="产品特点">
          <span><Check size={13} />支持常用办公格式</span>
          <span><Check size={13} />本地文件自主授权</span>
          <span><Check size={13} />任务成果清晰可查</span>
        </div>
      </div>
    </section>

    <section className="login-access">
      <div className="login-card">
        <div className="login-card-symbol"><Sparkles size={22} /></div>
        <header className="login-card-heading">
          <span>WELCOME TO AI MATE</span>
          <h2>{registering ? '创建你的账号' : '欢迎回来'}</h2>
          <p>{registering ? '注册即享 800 积分试用，完成后自动进入工作台。' : '登录你的账号，继续高效工作。'}</p>
        </header>
        <form onSubmit={(event) => void submit(event)}>
          <label className="login-field">
            <span>账号</span>
            <div className="login-input-wrap">
              <UserRound size={17} />
              <input aria-label={registering ? '注册账号' : '登录账号'} autoComplete="username" value={username} onChange={(event) => setUsername(event.target.value)} placeholder={registering ? '3–30 个字符' : '请输入 AI Mate 账号'} disabled={busy} />
            </div>
          </label>
          {registering && <label className="login-field">
            <span>昵称（可选）</span>
            <div className="login-input-wrap">
              <UserPlus size={17} />
              <input aria-label="注册昵称" autoComplete="nickname" value={nickName} onChange={(event) => setNickName(event.target.value)} placeholder="默认使用账号作为昵称" disabled={busy} maxLength={30} />
            </div>
          </label>}
          <label className="login-field">
            <span>密码</span>
            <div className="login-input-wrap">
              <LockKeyhole size={17} />
              <input aria-label={registering ? '注册密码' : '登录密码'} type={showPassword ? 'text' : 'password'} autoComplete={registering ? 'new-password' : 'current-password'} value={password} onChange={(event) => setPassword(event.target.value)} placeholder={registering ? '6–40 个字符' : '请输入登录密码'} disabled={busy} />
              <button type="button" className="password-toggle" aria-label={showPassword ? '隐藏密码' : '显示密码'} title={showPassword ? '隐藏密码' : '显示密码'} onClick={() => setShowPassword((current) => !current)} disabled={busy}>
                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </label>
          {registering && <label className="login-field">
            <span>确认密码</span>
            <div className="login-input-wrap">
              <LockKeyhole size={17} />
              <input aria-label="确认密码" type={showPassword ? 'text' : 'password'} autoComplete="new-password" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} placeholder="请再次输入密码" disabled={busy} />
            </div>
          </label>}
          {error && <div className="login-error" role="alert"><CircleAlert size={17} /><span>{error}</span></div>}
          <button type="submit" className="primary-button login-submit" disabled={busy}>
            {busy ? <LoaderCircle className="spin" size={18} /> : registering ? <UserPlus size={18} /> : <ArrowRight size={18} />}
            <span>{busy ? (registering ? '正在注册…' : '正在进入…') : registering ? '注册并进入 AI Mate' : '进入 AI Mate'}</span>
          </button>
        </form>
        <div className="login-divider"><span>{registering ? '已有账号' : '新用户'}</span></div>
        <button type="button" className="register-login-switch" onClick={switchMode} disabled={busy}>
          {registering ? <UserRound size={18} /> : <UserPlus size={18} />}
          <span>{registering ? '返回账号登录' : '注册新账号'}</span><ArrowRight size={16} />
        </button>
        <div className="login-privacy"><ShieldCheck size={15} /><span>密码仅用于本次登录或注册，不会保存</span></div>
        <footer className="login-card-footer">新用户注册即赠 800 积分试用（30 天）</footer>
      </div>
      <p className="login-access-note">AI Mate for Windows · 让工作更简单，让成果更出色</p>
    </section>
  </main>
}
