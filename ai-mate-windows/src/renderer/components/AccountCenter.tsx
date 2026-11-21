import { useCallback, useEffect, useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import {
  BadgeCheck, Check, ChevronUp, CircleAlert, Clock3, Coins,
  CreditCard, LoaderCircle, LogOut, Mail, Package, Phone, RefreshCw, ShoppingBag,
  UserRound, X,
} from 'lucide-react'
import type { AccountOverview, AppSettings, CreditPackage, ShopOrder, ShopProduct } from '@shared/types'

type AccountTab = 'account' | 'shop' | 'orders'

interface Props {
  settings: AppSettings
  collapsed?: boolean
  needsAttention?: boolean
  statusText?: string
  standalone?: boolean
  modelUnavailable?: boolean
  onLogout?: () => void
}

const tabs: Array<{ id: AccountTab; label: string }> = [
  { id: 'account', label: '账户' },
  { id: 'shop', label: '套餐' },
  { id: 'orders', label: '订单' },
]

export function formatMoney(cents: number): string {
  return `¥${(cents / 100).toFixed(2)}`
}

export function formatCredits(value: number): string {
  return value.toLocaleString('zh-CN')
}

function formatTime(value?: string): string {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : date.toLocaleString('zh-CN', { hour12: false })
}

export function nearestExpiringPackage(packages: CreditPackage[]): CreditPackage | undefined {
  return packages
    .filter((item) => item.remainingAmount > 0 && (item.status === undefined || item.status === 0) && item.expireTime && !Number.isNaN(new Date(item.expireTime).getTime()))
    .sort((a, b) => new Date(a.expireTime!).getTime() - new Date(b.expireTime!).getTime())[0]
}

function cleanError(error: unknown): string {
  return String(error).replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '').replace(/^Error: /, '')
}

function sourceLabel(source?: string): string {
  const labels: Record<string, string> = { trial: '试用发放', payment: '套餐购买', purchase: '套餐购买', register: '注册赠送', admin: '管理员发放', grant: '管理员发放' }
  return source ? labels[source.toLowerCase()] || source : '积分包'
}

function orderStatus(status: number): string {
  return status === 0 ? '待支付' : status === 1 ? '已发放' : '已取消'
}

function channelLabel(channel?: string): string {
  if (!channel) return '—'
  if (channel.toLowerCase() === 'demo') return 'demo（仅联调）'
  return channel.toLowerCase() === 'offline' ? '线下收款' : channel
}

function avatarUrl(serverUrl: string, avatar?: string): string | undefined {
  if (!avatar) return undefined
  try { return new URL(avatar, `${serverUrl.replace(/\/+$/, '')}/`).toString() } catch { return undefined }
}

export default function AccountCenter({ settings, collapsed = false, needsAttention = false, statusText = '', standalone = false, modelUnavailable = false, onLogout }: Props) {
  const [open, setOpen] = useState(false)
  const [overview, setOverview] = useState<AccountOverview | null>(null)
  const [activeTab, setActiveTab] = useState<AccountTab>('account')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [operationError, setOperationError] = useState('')
  const [notice, setNotice] = useState('')
  const [confirmProduct, setConfirmProduct] = useState<ShopProduct | null>(null)
  const [purchaseRequestId, setPurchaseRequestId] = useState('')
  const [purchasing, setPurchasing] = useState(false)
  const [orderBusy, setOrderBusy] = useState('')
  const [position, setPosition] = useState({ left: 12, bottom: 80, width: 480, maxHeight: 620 })
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLElement>(null)
  const mounted = useRef(true)
  const openRef = useRef(false)
  const requestSerial = useRef(0)

  useEffect(() => {
    mounted.current = true
    return () => { mounted.current = false; requestSerial.current += 1 }
  }, [])
  useEffect(() => { openRef.current = open }, [open])

  const updatePosition = useCallback(() => {
    const rect = triggerRef.current?.getBoundingClientRect()
    if (!rect) return
    const width = Math.min(500, window.innerWidth - 24)
    const left = Math.max(12, Math.min(rect.left, window.innerWidth - width - 12))
    setPosition({ left, width, bottom: window.innerHeight - rect.top + 10, maxHeight: Math.max(280, Math.min(680, rect.top - 22)) })
  }, [])

  const refresh = useCallback(async () => {
    const serial = ++requestSerial.current
    setLoading(true)
    setError('')
    try {
      const result = await window.desktop.getAccountOverview()
      if (mounted.current && openRef.current && serial === requestSerial.current) setOverview(result)
    } catch (cause) {
      if (mounted.current && openRef.current && serial === requestSerial.current) setError(cleanError(cause))
    } finally {
      if (mounted.current && serial === requestSerial.current) setLoading(false)
    }
  }, [])

  useEffect(() => { if (open) void refresh() }, [open, refresh])
  useEffect(() => {
    if (!open) return
    updatePosition()
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node) || panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setOpen(false)
      triggerRef.current?.focus()
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('resize', updatePosition)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('resize', updatePosition)
    }
  }, [open, updatePosition])

  const beginPurchase = (product: ShopProduct) => {
    setConfirmProduct(product)
    setPurchaseRequestId(window.crypto.randomUUID())
    setOperationError('')
    setNotice('')
  }

  const purchase = async () => {
    if (!confirmProduct || purchasing) return
    setPurchasing(true)
    setOperationError('')
    try {
      const order = await window.desktop.createShopOrder(confirmProduct.id, purchaseRequestId)
      if (!mounted.current) return
      setOverview((current) => current ? { ...current, orders: [order, ...current.orders.filter((item) => item.orderNo !== order.orderNo)] } : current)
      setConfirmProduct(null)
      setActiveTab('orders')
      setNotice(`订单 ${order.orderNo} 已创建，请完成后续支付确认。`)
      await refresh()
    } catch (cause) {
      if (mounted.current) setOperationError(cleanError(cause))
    } finally {
      if (mounted.current) setPurchasing(false)
    }
  }

  const mutateOrder = async (order: ShopOrder, action: 'pay' | 'cancel') => {
    if (orderBusy) return
    setOrderBusy(`${action}:${order.orderNo}`)
    setOperationError('')
    setNotice('')
    try {
      const updated = action === 'pay' ? await window.desktop.demoPayShopOrder(order.orderNo) : await window.desktop.cancelShopOrder(order.orderNo)
      if (!mounted.current) return
      setOverview((current) => current ? { ...current, orders: current.orders.map((item) => item.orderNo === updated.orderNo ? updated : item) } : current)
      setNotice(action === 'pay' ? '演示支付已完成，积分已发放。' : '订单已取消。')
      await refresh()
    } catch (cause) {
      if (mounted.current) setOperationError(cleanError(cause))
    } finally {
      if (mounted.current) setOrderBusy('')
    }
  }

  const user = overview?.user
  const displayName = user?.nickName || settings.cloud.nickName || user?.userName || settings.cloud.username || 'AI Mate 用户'
  const accountName = user?.userName || settings.cloud.username || '—'
  const nearest = nearestExpiringPackage(overview?.packages || [])
  const products = (overview?.shop.products || []).filter((product) => product.status === 0).sort((a, b) => a.sort - b.sort)
  const trigger = standalone
    ? <button ref={triggerRef} type="button" className="secondary-button account-center-standalone-trigger" aria-haspopup="dialog" aria-expanded={open} aria-controls="account-center-popover" onClick={() => setOpen((value) => !value)}><UserRound size={17} />账户中心 · 积分 / 套餐 / 订单<ChevronUp size={15} /></button>
    : <button ref={triggerRef} type="button" className={`provider-status ${needsAttention ? 'needs-key' : ''} ${open ? 'is-open' : ''}`} title="账户中心：积分、套餐与订单" aria-label="打开账户中心" aria-haspopup="dialog" aria-expanded={open} aria-controls="account-center-popover" onClick={() => setOpen((value) => !value)}>
      <span className="provider-icon">{displayName.slice(0, 1).toUpperCase()}</span>
      {!collapsed && <div><strong>{displayName}</strong><small>{statusText || '账户中心 · 查看积分与套餐'}</small></div>}
      {!collapsed && <ChevronUp className={open ? 'account-chevron open' : 'account-chevron'} size={14} />}
    </button>

  const panel = open ? createPortal(<section
    ref={panelRef}
    id="account-center-popover"
    className="account-center-panel"
    role="dialog"
    aria-modal="false"
    aria-label="账户中心"
    style={{ left: position.left, bottom: position.bottom, width: position.width, maxHeight: position.maxHeight } as CSSProperties}
  >
    <header className="account-center-header">
      <div className="account-profile">
        <span className="account-avatar">{displayName.slice(0, 1).toUpperCase()}{user?.avatar && <img src={avatarUrl(settings.cloud.serverUrl, user.avatar)} alt="" onError={(event) => { event.currentTarget.hidden = true }} />}</span>
        <div><strong>{displayName}</strong><span>账号：{accountName}</span></div>
      </div>
      <div className="account-header-actions">
        <button className="icon-button" type="button" aria-label="刷新账户信息" title="刷新账户信息" disabled={loading} onClick={() => void refresh()}><RefreshCw className={loading ? 'spin' : ''} size={16} /></button>
        {onLogout && <button className="icon-button account-logout-button" type="button" aria-label="退出登录" title="退出登录" onClick={() => { setOpen(false); onLogout() }}><LogOut size={16} /></button>}
        <button className="icon-button" type="button" aria-label="关闭账户中心" onClick={() => { setOpen(false); triggerRef.current?.focus() }}><X size={17} /></button>
      </div>
    </header>
    <div className="account-credit-summary">
      <div><span>可用积分</span><strong>{overview ? formatCredits(overview.credit.balance) : '—'}</strong></div>
      <div><span>冻结积分</span><strong>{overview ? formatCredits(overview.credit.frozenBalance) : '—'}</strong></div>
      <div className="account-next-expiry"><span>最近到期积分</span>{nearest ? <strong>{formatCredits(nearest.remainingAmount)} <small>{formatTime(nearest.expireTime)}</small></strong> : <strong className="muted">暂无</strong>}</div>
    </div>
    {modelUnavailable && <div className="account-model-hint"><CircleAlert size={15} /><span>当前暂无可用模型。可查看积分或购买套餐，待模型上架后点击“刷新可用模型”进入工作台。</span></div>}
    <nav className="account-center-tabs" role="tablist" aria-label="账户功能">
      {tabs.map((tab) => <button key={tab.id} type="button" role="tab" aria-selected={activeTab === tab.id} className={activeTab === tab.id ? 'active' : ''} onClick={() => { setActiveTab(tab.id); setOperationError(''); setNotice('') }}>{tab.label}{tab.id === 'orders' && overview?.orders.some((order) => order.status === 0) ? <span className="account-tab-dot" /> : null}</button>)}
    </nav>
    <div className="account-center-body">
      {loading && !overview && <div className="account-center-state"><LoaderCircle className="spin" size={23} /><p>正在加载账户信息…</p></div>}
      {error && !overview && <div className="account-center-state error"><CircleAlert size={23} /><p>{error}</p><button className="secondary-button small" type="button" onClick={() => void refresh()}>重新加载</button></div>}
      {overview && <>
        {(operationError || (error && overview)) && <div className="account-inline-message error" role="alert"><CircleAlert size={15} /><span>{operationError || error}</span>{error && !operationError && <button type="button" onClick={() => void refresh()}>重试</button>}</div>}
        {notice && <div className="account-inline-message success" role="status"><Check size={15} /><span>{notice}</span></div>}
        {activeTab === 'account' && <div role="tabpanel" className="account-tab-content">
          <section className="account-section"><h3>账号资料</h3><dl className="account-details">
            <div><dt><UserRound size={14} />昵称 / 账号</dt><dd>{displayName} · {accountName}</dd></div>
            <div><dt><Mail size={14} />邮箱</dt><dd>{user?.email || '未填写'}</dd></div>
            <div><dt><Phone size={14} />电话</dt><dd>{user?.phonenumber || '未填写'}</dd></div>
            <div><dt><Clock3 size={14} />注册时间</dt><dd>{formatTime(user?.createTime)}</dd></div>
          </dl></section>
          <section className="account-section"><h3>积分概览</h3><div className="account-credit-totals"><span>累计发放 <strong>{formatCredits(overview.credit.totalGranted)}</strong></span><span>累计消耗 <strong>{formatCredits(overview.credit.totalConsumed)}</strong></span></div>
            {nearest ? <div className="account-expiry-card"><Clock3 size={17} /><div><strong>{formatCredits(nearest.remainingAmount)} 积分将于 {formatTime(nearest.expireTime)} 到期</strong><span>{sourceLabel(nearest.sourceType)} · 本批次共 {formatCredits(nearest.totalAmount)} 积分</span></div></div> : <p className="account-empty-note">暂无带到期时间的可用积分包。</p>}
          </section>
        </div>}
        {activeTab === 'shop' && <div role="tabpanel" className="account-tab-content">
          <div className="account-section-heading"><div><h3>积分套餐</h3><p>按次购买，不自动续费；月度套餐同样不会自动扣款。</p></div></div>
          {confirmProduct && <section className="purchase-confirmation"><h3>确认创建订单</h3><dl><div><dt>套餐</dt><dd>{confirmProduct.productName}</dd></div><div><dt>积分 / 有效期</dt><dd>{formatCredits(confirmProduct.credits)} 积分 · {confirmProduct.validityDays} 天</dd></div><div><dt>订单金额</dt><dd>{formatMoney(confirmProduct.priceCents)}</dd></div></dl><p>创建后生成待支付订单，本次操作不会自动扣款。</p><div className="account-action-row"><button className="secondary-button small" type="button" disabled={purchasing} onClick={() => setConfirmProduct(null)}>返回</button><button className="primary-button" type="button" disabled={purchasing} onClick={() => void purchase()}>{purchasing && <LoaderCircle className="spin" size={14} />}{purchasing ? '正在创建…' : '确认创建订单'}</button></div></section>}
          {!products.length && <div className="account-center-state compact"><ShoppingBag size={22} /><p>暂无上架套餐，请稍后查看。</p></div>}
          <div className="product-list">{products.map((product) => <article className="account-product-card" key={product.id}>
            <div className="product-card-title"><span className="product-icon"><Package size={18} /></span><div><h4>{product.productName}</h4><small>{product.productCode}</small></div><strong>{formatMoney(product.priceCents)}</strong></div>
            {product.description && <p>{product.description}</p>}
            <div className="product-meta"><span><Coins size={14} />{formatCredits(product.credits)} 积分</span><span><Clock3 size={14} />有效 {product.validityDays} 天</span></div>
            <button className="primary-button" type="button" disabled={purchasing} onClick={() => beginPurchase(product)}>购买此套餐</button>
          </article>)}</div>
        </div>}
        {activeTab === 'orders' && <div role="tabpanel" className="account-tab-content">
          <div className="account-section-heading"><div><h3>我的订单</h3><p>订单支付与积分到账状态以服务端记录为准。</p></div></div>
          {!overview.orders.length && <div className="account-center-state compact"><CreditCard size={22} /><p>暂无订单，可先在“套餐”中选择积分包。</p><button className="text-button" type="button" onClick={() => setActiveTab('shop')}>查看套餐</button></div>}
          <div className="order-list">{overview.orders.map((order) => <article className="account-order-card" key={order.orderNo}>
            <div className="order-card-heading"><div><h4>{order.productName}</h4><span title={order.orderNo}>订单号：{order.orderNo}</span></div><span className={`account-status status-${order.status}`}>{orderStatus(order.status)}</span></div>
            <div className="order-card-meta"><span>{formatCredits(order.credits)} 积分 · 有效 {order.validityDays} 天</span><strong>{formatMoney(order.amountCents)}</strong></div>
            <small>创建时间：{formatTime(order.createTime)}</small>
            {order.status === 1 && <div className="order-result success"><BadgeCheck size={15} /><span>已发放 {formatCredits(order.credits)} 积分 · 支付渠道：{channelLabel(order.payChannel)}</span></div>}
            {order.status === 1 && order.paidTime && <small>支付时间：{formatTime(order.paidTime)}</small>}
            {order.status === 2 && <div className="order-result"><span>订单已取消，无需继续操作。</span></div>}
            {order.status === 0 && (overview.shop.demoPaymentEnabled ? <div className="demo-payment-box"><p><strong>联调演示支付</strong><span>仅用于联调，不是真实付款</span></p><div className="account-action-row"><button className="secondary-button small" type="button" disabled={Boolean(orderBusy)} onClick={() => void mutateOrder(order, 'cancel')}>{orderBusy === `cancel:${order.orderNo}` ? '取消中…' : '取消订单'}</button><button className="primary-button" type="button" disabled={Boolean(orderBusy)} onClick={() => void mutateOrder(order, 'pay')}>{orderBusy === `pay:${order.orderNo}` && <LoaderCircle className="spin" size={14} />}{orderBusy === `pay:${order.orderNo}` ? '处理中…' : '演示支付并领取'}</button></div></div> : <div className="offline-payment-box"><p>订单已提交，管理员确认收款后到账</p><button className="secondary-button small" type="button" disabled={Boolean(orderBusy)} onClick={() => void mutateOrder(order, 'cancel')}>{orderBusy === `cancel:${order.orderNo}` ? '取消中…' : '取消订单'}</button></div>)}
          </article>)}</div>
        </div>}
      </>}
    </div>
  </section>, document.body) : null

  return <>{trigger}{panel}</>
}

