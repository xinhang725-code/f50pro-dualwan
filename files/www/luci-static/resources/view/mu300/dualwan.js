'use strict';
'require view';
'require rpc';
'require poll';
'require ui';
'require mu300.common as M';

var callStatus = rpc.declare({
	object: 'unisoc-dualwan',
	method: 'status',
	nobatch: true,
	expect: { '': {} }
});

var callApply = rpc.declare({
	object: 'unisoc-dualwan',
	method: 'apply',
	params: [
		'mode', 'policy', 'weight_wan', 'auto_weight', 'wifi_saver',
		'portal_detect', 'auto_failover', 'sticky_sensitive', 'ipv6_keep_cellular'
	],
	nobatch: true,
	expect: { '': {} }
});

var callSpeedStart = rpc.declare({
	object: 'unisoc-dualwan',
	method: 'speedtest_start',
	params: ['kind'],
	nobatch: true,
	expect: { '': {} }
});

var MODES = [
	['all', '全部叠加（直连 + 代理双线）'],
	['direct_only', '仅直连叠加（代理走主线）'],
	['proxy_only', '仅代理叠加（直连走主线）'],
	['wan_first', '5G 优先（Wi-Fi 故障热备）'],
	['wwan_first', 'Wi-Fi 优先（5G 故障热备）'],
	['off', '关闭（恢复原状）']
];

var POLICIES = [
	['balanced', '智能均衡（新连接加权，敏感业务固定）'],
	['stable', '稳定模式（按客户端 + 目标 IP 固定出口）'],
	['turbo', '极速模式（全部新连接并发加权）']
];

var REASON_TEXT = {
	disabled: '已关闭，沿用系统默认路由',
	manual_weight: '按手动权重双线分发',
	auto_weight: '已按测速/延迟自动调权',
	wifi_saver_prefer_wifi: '省流量模式：校园网优先（空闲）',
	wifi_saver_overflow: '省流量模式：校园网拥塞，5G 溢出加速中',
	wan_first: '5G 优先主用，Wi-Fi 待命热备',
	wwan_first: 'Wi-Fi 优先主用，5G 待命热备',
	wwan_offline_failover: 'Wi-Fi 离线，已自动切换至 5G',
	wwan_portal_failover: 'Wi-Fi 需要校园网认证，已隔离并切换至 5G',
	wan_offline_failover: '5G 异常，已自动切换至 Wi-Fi（含 DNS 接管）',
	both_offline_fallback_wan: '双线均探测异常，回退默认出口',
	daemon_starting: '服务初始化中…'
};

var HEALTH_LABEL = {
	online: ['在线', 'ok'],
	portal: ['需认证', 'warn'],
	offline: ['离线', 'err'],
	unknown: ['探测中', 'muted']
};

function fmtMbps(v) {
	var n = Number(v);
	if (!isFinite(n) || n < 0) return '0.0 Mbps';
	return n.toFixed(n >= 100 ? 0 : 1) + ' Mbps';
}

function fmtRtt(v) {
	var n = Number(v);
	if (v == null || !isFinite(n)) return '-- ms';
	return Math.round(n) + ' ms';
}

function injectStyle() {
	if (document.getElementById('mu300-dualwan-style')) return;
	var css = [
		'.dw-wrap{max-width:920px;margin:0 auto;display:flex;flex-direction:column;gap:14px}',
		'.dw-card{background:var(--surface,var(--background-alt,#fff));border:1px solid var(--hairline,var(--border,#e5e7eb));border-radius:14px;padding:16px 18px}',
		'.dw-head{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:10px}',
		'.dw-title{font-size:18px;font-weight:700;margin:0;display:flex;align-items:center;gap:10px}',
		'.dw-badge{font-size:12px;font-weight:600;padding:3px 10px;border-radius:999px}',
		'.dw-badge.ok{background:color-mix(in srgb,var(--success,#16a34a) 16%,transparent);color:var(--success,#16a34a)}',
		'.dw-badge.warn{background:color-mix(in srgb,var(--warning,#d97706) 16%,transparent);color:var(--warning,#d97706)}',
		'.dw-badge.err{background:color-mix(in srgb,var(--danger,#dc2626) 16%,transparent);color:var(--danger,#dc2626)}',
		'.dw-badge.muted{background:color-mix(in srgb,var(--text-muted,#6b7280) 14%,transparent);color:var(--text-muted,#6b7280)}',
		'.dw-sub{font-size:12px;color:var(--text-muted,#6b7280);margin-top:4px}',
		'.dw-grid2{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px}',
		'@media(max-width:680px){.dw-grid2{grid-template-columns:1fr}}',
		'.dw-link-card{background:color-mix(in srgb,var(--surface,var(--background-alt,#fff)) 94%,var(--brand,#2563eb));border:1px solid var(--hairline,var(--border,#e5e7eb));border-radius:12px;padding:14px}',
		'.dw-link-top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:10px}',
		'.dw-link-name{font-weight:700;font-size:14px;display:flex;align-items:center;gap:7px}',
		'.dw-dot{width:9px;height:9px;border-radius:50%;display:inline-block}',
		'.dw-dot.ok{background:var(--success,#16a34a)}.dw-dot.warn{background:var(--warning,#d97706)}.dw-dot.err{background:var(--danger,#dc2626)}.dw-dot.muted{background:var(--text-muted,#9ca3af)}',
		'.dw-metrics{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}',
		'.dw-metric-k{font-size:11px;color:var(--text-muted,#6b7280)}.dw-metric-v{font-size:15px;font-weight:700;font-variant-numeric:tabular-nums}',
		'.dw-total{display:flex;align-items:center;justify-content:space-around;flex-wrap:wrap;gap:12px;padding:12px;border-radius:10px;background:color-mix(in srgb,var(--brand,#2563eb) 9%,transparent);margin-top:12px}',
		'.dw-total-item{text-align:center}.dw-total-v{font-size:20px;font-weight:800;color:var(--brand,#2563eb);font-variant-numeric:tabular-nums}',
		'.dw-row{display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid var(--hairline,var(--border,#e5e7eb))}',
		'.dw-row:last-child{border-bottom:none}',
		'.dw-row-label{font-weight:600;font-size:14px}.dw-row-desc{font-size:12px;color:var(--text-muted,#6b7280);margin-top:2px}',
		'.dw-select{min-width:240px;max-width:100%;padding:6px 10px;border-radius:8px;border:1px solid var(--hairline,var(--border,#d1d5db));background:var(--surface,#fff);color:inherit}',
		'.dw-slider-box{display:flex;flex-direction:column;gap:8px;padding:12px 0;border-bottom:1px solid var(--hairline,var(--border,#e5e7eb))}',
		'.dw-slider-head{display:flex;justify-content:space-between;font-size:13px;font-weight:600;font-variant-numeric:tabular-nums}',
		'.dw-slider{width:100%;accent-color:var(--brand,#2563eb)}',
		'.dw-switch{width:42px;height:24px;accent-color:var(--brand,#2563eb);cursor:pointer}',
		'.dw-actions{display:flex;flex-wrap:wrap;gap:10px;margin-top:14px}',
		'.dw-btn{padding:8px 16px;border-radius:9px;border:1px solid var(--hairline,var(--border,#d1d5db));background:var(--surface,#fff);color:inherit;font-weight:600;cursor:pointer}',
		'.dw-btn.primary{background:var(--brand,#2563eb);border-color:var(--brand,#2563eb);color:#fff}',
		'.dw-btn.danger{color:var(--danger,#dc2626);border-color:color-mix(in srgb,var(--danger,#dc2626) 40%,transparent)}',
		'.dw-btn:disabled{opacity:.55;cursor:not-allowed}',
		'.dw-speed-box{margin-top:12px;padding:12px 14px;border-radius:10px;background:color-mix(in srgb,var(--text-muted,#6b7280) 8%,transparent);font-size:13px;line-height:1.6}'
	].join('');
	var el = document.createElement('style');
	el.id = 'mu300-dualwan-style';
	el.textContent = css;
	document.head.appendChild(el);
}

return view.extend({
	dirty: false,
	draft: null,
	refs: {},

	load: function() {
		return callStatus().catch(function(e) {
			return { ok: false, error: String(e) };
		});
	},

	buildControlRow: function(label, desc, control) {
		return E('div', { 'class': 'dw-row' }, [
			E('div', {}, [
				E('div', { 'class': 'dw-row-label' }, label),
				desc ? E('div', { 'class': 'dw-row-desc' }, desc) : ''
			]),
			control
		]);
	},

	buildToggle: function(key, label, desc) {
		var self = this;
		var cb = E('input', {
			'type': 'checkbox',
			'class': 'dw-switch',
			'checked': this.draft[key] ? 'checked' : null,
			'change': function() {
				self.draft[key] = !!cb.checked;
				self.dirty = true;
				self.syncControls();
			}
		});
		this.refs['cb_' + key] = cb;
		return this.buildControlRow(label, desc, cb);
	},

	syncControls: function() {
		var d = this.draft;
		if (!d) return;
		if (this.refs.sel_mode) this.refs.sel_mode.value = d.mode;
		if (this.refs.sel_policy) this.refs.sel_policy.value = d.policy;
		if (this.refs.slider_w) {
			this.refs.slider_w.value = String(d.weight_wan);
			this.refs.slider_w.disabled = !!d.auto_weight || d.mode === 'off' || d.mode === 'wan_first' || d.mode === 'wwan_first';
		}
		if (this.refs.lbl_w5g) this.refs.lbl_w5g.textContent = '5G 蜂窝权重 ' + d.weight_wan + '%';
		if (this.refs.lbl_ww) this.refs.lbl_ww.textContent = 'Wi-Fi 中继权重 ' + (100 - d.weight_wan) + '%';
		['auto_weight', 'wifi_saver', 'portal_detect', 'auto_failover', 'sticky_sensitive', 'ipv6_keep_cellular'].forEach(function(k) {
			if (this.refs['cb_' + k]) this.refs['cb_' + k].checked = !!d[k];
		}, this);
	},

	updateLive: function(data) {
		if (!data || !data.ok) return;
		var st = data.state || {};
		var cfg = data.config || {};
		var wan = st.wan || {};
		var wwan = st.wwan || {};
		var sys = st.system || {};

		if (!this.dirty) {
			this.draft = Object.assign({}, cfg);
			this.syncControls();
		}

		// Top badge & subtitle
		var badgeText = st.enabled ? '已启用' : '已关闭';
		var badgeCls = st.enabled ? 'ok' : 'muted';
		if (st.enabled && (st.effective_reason === 'wwan_offline_failover' || st.effective_reason === 'wwan_portal_failover' || st.effective_reason === 'wan_offline_failover')) {
			badgeText = '单线降级运行';
			badgeCls = 'warn';
		}
		if (this.refs.top_badge) {
			this.refs.top_badge.className = 'dw-badge ' + badgeCls;
			this.refs.top_badge.textContent = badgeText;
		}
		var reason = REASON_TEXT[st.effective_reason] || st.effective_reason || '';
		var temps = sys.temps_c || {};
		var tempStr = temps['skin-thmzone'] != null ? (' · 机身 ' + temps['skin-thmzone'] + '°C') : '';
		var loadStr = sys.load1 != null ? (' · 负载 ' + Number(sys.load1).toFixed(2)) : '';
		if (this.refs.top_sub) {
			this.refs.top_sub.textContent = reason + ' · 实际生效权重 5G ' + (st.eff_w5g != null ? st.eff_w5g : 100) + '% / Wi-Fi ' + (st.eff_wwifi != null ? st.eff_wwifi : 0) + '%' + tempStr + loadStr;
		}

		// WAN card
		var wh = HEALTH_LABEL[wan.health] || HEALTH_LABEL.unknown;
		if (this.refs.wan_dot) this.refs.wan_dot.className = 'dw-dot ' + wh[1];
		if (this.refs.wan_badge) {
			this.refs.wan_badge.className = 'dw-badge ' + wh[1];
			this.refs.wan_badge.textContent = wh[0] + (wan.dev ? ' · ' + wan.dev : '');
		}
		if (this.refs.wan_dl) this.refs.wan_dl.textContent = fmtMbps(wan.rx_mbps);
		if (this.refs.wan_ul) this.refs.wan_ul.textContent = fmtMbps(wan.tx_mbps);
		if (this.refs.wan_rtt) this.refs.wan_rtt.textContent = fmtRtt(wan.rtt_ms);
		if (this.refs.wan_meta) {
			this.refs.wan_meta.textContent = 'IP: ' + (wan.ip || '--') + ' · 生效权重 ' + (st.eff_w5g != null ? st.eff_w5g : 100) + '%' + (cfg.wan_baseline_mbps > 0 ? (' · 测速基线 ' + cfg.wan_baseline_mbps + ' Mbps') : '');
		}

		// WWAN card
		var wwh = HEALTH_LABEL[wwan.health] || HEALTH_LABEL.unknown;
		if (this.refs.wwan_dot) this.refs.wwan_dot.className = 'dw-dot ' + wwh[1];
		if (this.refs.wwan_badge) {
			this.refs.wwan_badge.className = 'dw-badge ' + wwh[1];
			this.refs.wwan_badge.textContent = wwh[0] + (wwan.ssid ? ' · ' + wwan.ssid : (wwan.dev ? ' · ' + wwan.dev : ''));
		}
		if (this.refs.wwan_dl) this.refs.wwan_dl.textContent = fmtMbps(wwan.rx_mbps);
		if (this.refs.wwan_ul) this.refs.wwan_ul.textContent = fmtMbps(wwan.tx_mbps);
		if (this.refs.wwan_rtt) this.refs.wwan_rtt.textContent = fmtRtt(wwan.rtt_ms);
		if (this.refs.wwan_meta) {
			var sig = wwan.signal_dbm != null ? (' · 信号 ' + wwan.signal_dbm + ' dBm') : '';
			var phy = wwan.phy_rx_mbps != null ? (' · 协商 ' + wwan.phy_rx_mbps + 'M') : '';
			var pnote = wwan.health === 'portal' && wwan.portal_url ? (' · 认证地址: ' + wwan.portal_url) : '';
			this.refs.wwan_meta.textContent = 'IP: ' + (wwan.ip || '--') + ' · 生效权重 ' + (st.eff_wwifi != null ? st.eff_wwifi : 0) + '%' + sig + phy + (cfg.wwan_baseline_mbps > 0 ? (' · 测速基线 ' + cfg.wwan_baseline_mbps + ' Mbps') : '') + pnote;
		}

		// Totals
		if (this.refs.tot_dl) this.refs.tot_dl.textContent = fmtMbps(st.total_rx_mbps);
		if (this.refs.tot_ul) this.refs.tot_ul.textContent = fmtMbps(st.total_tx_mbps);

		// Speedtest status
		var sp = data.speedtest || {};
		var busy = !!sp.pending;
		if (this.refs.btn_sp_single) this.refs.btn_sp_single.disabled = busy;
		if (this.refs.btn_sp_agg) this.refs.btn_sp_agg.disabled = busy;
		if (this.refs.speed_box) {
			if (sp.empty) {
				this.refs.speed_box.style.display = 'none';
			} else {
				this.refs.speed_box.style.display = '';
				if (busy) {
					this.refs.speed_box.textContent = (sp.kind === 'single' ? '正在执行单线测速（依次测 5G 与 Wi-Fi，约 8–10 秒）…' : '正在执行双线叠加测速（5G + Wi-Fi 并发，约 5 秒）…');
				} else if (!sp.ok) {
					this.refs.speed_box.textContent = '测速失败：' + (sp.error || '未知错误');
				} else if (sp.kind === 'single') {
					this.refs.speed_box.textContent = '单线测速结果：5G 蜂窝 ' + fmtMbps(sp.wan_mbps) + ' ｜ Wi-Fi 中继 ' + fmtMbps(sp.wwan_mbps) + ' ｜ 理论相加 ' + fmtMbps(sp.sum_mbps) + '（已保存为自动调权与省流量基线）';
				} else {
					this.refs.speed_box.textContent = '叠加测速结果：实时总下载 ' + fmtMbps(sp.total_mbps) + '（5G ' + fmtMbps(sp.wan_mbps) + ' + Wi-Fi ' + fmtMbps(sp.wwan_mbps) + '）';
				}
			}
		}
	},

	saveDraft: function(override) {
		var self = this;
		var payload = Object.assign({}, this.draft, override || {});
		if (this.refs.btn_save) this.refs.btn_save.disabled = true;
		return callApply(
			payload.mode,
			payload.policy,
			Number(payload.weight_wan),
			!!payload.auto_weight,
			!!payload.wifi_saver,
			!!payload.portal_detect,
			!!payload.auto_failover,
			!!payload.sticky_sensitive,
			!!payload.ipv6_keep_cellular
		).then(function(res) {
			if (self.refs.btn_save) self.refs.btn_save.disabled = false;
			if (!res || res.ok === false) {
				ui.addNotification(null, E('p', '应用失败：' + (res && res.error ? res.error : '未知错误')), 'error');
				return;
			}
			self.dirty = false;
			self.draft = Object.assign({}, res.config || payload);
			self.syncControls();
			self.updateLive(res);
			ui.addNotification(null, E('p', payload.mode === 'off' ? '已关闭双网叠加并完整恢复原路由配置。' : '双网叠加配置已保存并即时生效。'), 'info');
		}).catch(function(e) {
			if (self.refs.btn_save) self.refs.btn_save.disabled = false;
			ui.addNotification(null, E('p', '请求异常：' + String(e)), 'error');
		});
	},

	triggerSpeed: function(kind) {
		var self = this;
		if (this.refs.btn_sp_single) this.refs.btn_sp_single.disabled = true;
		if (this.refs.btn_sp_agg) this.refs.btn_sp_agg.disabled = true;
		callSpeedStart(kind).then(function(res) {
			if (!res || !res.ok) {
				ui.addNotification(null, E('p', '启动测速失败：' + (res && res.error ? res.error : '正忙')), 'warning');
			}
			return callStatus();
		}).then(function(st) {
			if (st) self.updateLive(st);
		}).catch(function(e) {
			ui.addNotification(null, E('p', '测速调用失败：' + String(e)), 'error');
		});
	},

	render: function(initial) {
		injectStyle();
		if (M && M.localizeMenu) M.localizeMenu();

		var self = this;
		this.draft = Object.assign({
			mode: 'off', policy: 'balanced', weight_wan: 65,
			auto_weight: false, wifi_saver: false, portal_detect: true,
			auto_failover: true, sticky_sensitive: true, ipv6_keep_cellular: true
		}, (initial && initial.config) || {});

		var selMode = E('select', {
			'class': 'dw-select',
			'change': function() { self.draft.mode = selMode.value; self.dirty = true; self.syncControls(); }
		}, MODES.map(function(m) { return E('option', { 'value': m[0] }, m[1]); }));
		this.refs.sel_mode = selMode;

		var selPolicy = E('select', {
			'class': 'dw-select',
			'change': function() { self.draft.policy = selPolicy.value; self.dirty = true; }
		}, POLICIES.map(function(p) { return E('option', { 'value': p[0] }, p[1]); }));
		this.refs.sel_policy = selPolicy;

		var slider = E('input', {
			'type': 'range', 'min': '0', 'max': '100', 'step': '5',
			'class': 'dw-slider', 'value': String(this.draft.weight_wan),
			'input': function() {
				self.draft.weight_wan = Number(slider.value);
				self.dirty = true;
				self.syncControls();
			}
		});
		this.refs.slider_w = slider;

		this.refs.top_badge = E('span', { 'class': 'dw-badge muted' }, '读取中');
		this.refs.top_sub = E('div', { 'class': 'dw-sub' }, '正在同步双网状态…');

		this.refs.wan_dot = E('span', { 'class': 'dw-dot muted' });
		this.refs.wan_badge = E('span', { 'class': 'dw-badge muted' }, '探测中');
		this.refs.wan_dl = E('div', { 'class': 'dw-metric-v' }, '0.0 Mbps');
		this.refs.wan_ul = E('div', { 'class': 'dw-metric-v' }, '0.0 Mbps');
		this.refs.wan_rtt = E('div', { 'class': 'dw-metric-v' }, '-- ms');
		this.refs.wan_meta = E('div', { 'class': 'dw-sub', 'style': 'margin-top:8px' }, '--');

		this.refs.wwan_dot = E('span', { 'class': 'dw-dot muted' });
		this.refs.wwan_badge = E('span', { 'class': 'dw-badge muted' }, '探测中');
		this.refs.wwan_dl = E('div', { 'class': 'dw-metric-v' }, '0.0 Mbps');
		this.refs.wwan_ul = E('div', { 'class': 'dw-metric-v' }, '0.0 Mbps');
		this.refs.wwan_rtt = E('div', { 'class': 'dw-metric-v' }, '-- ms');
		this.refs.wwan_meta = E('div', { 'class': 'dw-sub', 'style': 'margin-top:8px' }, '--');

		this.refs.tot_dl = E('div', { 'class': 'dw-total-v' }, '0.0 Mbps');
		this.refs.tot_ul = E('div', { 'class': 'dw-total-v' }, '0.0 Mbps');

		this.refs.lbl_w5g = E('span', {}, '');
		this.refs.lbl_ww = E('span', {}, '');

		this.refs.btn_save = E('button', { 'class': 'dw-btn primary', 'click': function() { self.saveDraft(); } }, '保存并应用');
		this.refs.btn_sp_single = E('button', { 'class': 'dw-btn', 'click': function() { self.triggerSpeed('single'); } }, '单线测速');
		this.refs.btn_sp_agg = E('button', { 'class': 'dw-btn', 'click': function() { self.triggerSpeed('aggregate'); } }, '叠加测速');
		this.refs.btn_reset = E('button', {
			'class': 'dw-btn danger',
			'click': function() { self.saveDraft({ mode: 'off' }); }
		}, '一键关闭并恢复原状');
		this.refs.speed_box = E('div', { 'class': 'dw-speed-box', 'style': 'display:none' }, '');

		var viewNode = E('div', { 'class': 'dw-wrap' }, [
			// Status & live throughput card
			E('div', { 'class': 'dw-card' }, [
				E('div', { 'class': 'dw-head' }, [
					E('div', {}, [
						E('h2', { 'class': 'dw-title' }, ['双网叠加', this.refs.top_badge]),
						this.refs.top_sub
					])
				]),
				E('div', { 'class': 'dw-grid2', 'style': 'margin-top:14px' }, [
					E('div', { 'class': 'dw-link-card' }, [
						E('div', { 'class': 'dw-link-top' }, [
							E('div', { 'class': 'dw-link-name' }, [this.refs.wan_dot, '5G 蜂窝网络']),
							this.refs.wan_badge
						]),
						E('div', { 'class': 'dw-metrics' }, [
							E('div', {}, [E('div', { 'class': 'dw-metric-k' }, '实时下载'), this.refs.wan_dl]),
							E('div', {}, [E('div', { 'class': 'dw-metric-k' }, '实时上传'), this.refs.wan_ul]),
							E('div', {}, [E('div', { 'class': 'dw-metric-k' }, '探测延迟'), this.refs.wan_rtt])
						]),
						this.refs.wan_meta
					]),
					E('div', { 'class': 'dw-link-card' }, [
						E('div', { 'class': 'dw-link-top' }, [
							E('div', { 'class': 'dw-link-name' }, [this.refs.wwan_dot, 'Wi-Fi 中继']),
							this.refs.wwan_badge
						]),
						E('div', { 'class': 'dw-metrics' }, [
							E('div', {}, [E('div', { 'class': 'dw-metric-k' }, '实时下载'), this.refs.wwan_dl]),
							E('div', {}, [E('div', { 'class': 'dw-metric-k' }, '实时上传'), this.refs.wwan_ul]),
							E('div', {}, [E('div', { 'class': 'dw-metric-k' }, '探测延迟'), this.refs.wwan_rtt])
						]),
						this.refs.wwan_meta
					])
				]),
				E('div', { 'class': 'dw-total' }, [
					E('div', { 'class': 'dw-total-item' }, [
						E('div', { 'class': 'dw-metric-k' }, '实时总下载（5G + Wi-Fi）'),
						this.refs.tot_dl
					]),
					E('div', { 'class': 'dw-total-item' }, [
						E('div', { 'class': 'dw-metric-k' }, '实时总上传（5G + Wi-Fi）'),
						this.refs.tot_ul
					])
				])
			]),

			// Settings card
			E('div', { 'class': 'dw-card' }, [
				this.buildControlRow('工作模式', '控制直连流量与 OpenBox 代理出站的叠加范围；选择关闭可彻底清除双网规则。', selMode),
				this.buildControlRow('调度策略', '智能均衡支持多线程下载叠加，同时保持游戏/SSH 等敏感业务固定出口不掉线。', selPolicy),
				E('div', { 'class': 'dw-slider-box' }, [
					E('div', { 'class': 'dw-slider-head' }, [this.refs.lbl_w5g, this.refs.lbl_ww]),
					slider,
					E('div', { 'class': 'dw-row-desc' }, '开启「自动调整权重」或「节省蜂窝流量」时，实际生效权重将由守护进程动态接管。')
				]),
				this.buildToggle('auto_weight', '自动调整权重', '按单线测速基线与探测延迟自动计算 5G / Wi-Fi 分配比例（范围 20%–80%）。'),
				this.buildToggle('wifi_saver', '节省蜂窝流量（校园网优先）', '校园网在线且不拥塞时 90% 流量走 Wi-Fi，仅在拥塞或断网时自动启用 5G 补速。'),
				this.buildToggle('portal_detect', '校园网认证检测', '自动识别 302 跳转等门户拦截，隔离未认证 Wi-Fi 并保留认证页面直通 wlan1。'),
				this.buildToggle('auto_failover', '故障自动切换', '任一链路连续探测失败自动摘除并切至另一线，恢复后自动重新加入叠加。'),
				this.buildToggle('sticky_sensitive', '敏感业务固定出口', '智能均衡模式下对游戏 UDP、SSH/远程端口等保持固定出口，降低掉线风险。'),
				this.buildToggle('ipv6_keep_cellular', 'IPv6 保持蜂窝出口', '开启时直连保留 5G 原生 IPv6；关闭时抑制 LAN 侧 IPv6 转发，使双栈站全部走 IPv4 双网叠加。'),
				E('div', { 'class': 'dw-actions' }, [
					this.refs.btn_save,
					this.refs.btn_sp_single,
					this.refs.btn_sp_agg,
					this.refs.btn_reset
				]),
				this.refs.speed_box
			])
		]);

		this.syncControls();
		this.updateLive(initial);

		poll.add(function() {
			return callStatus().then(function(res) {
				self.updateLive(res);
			}).catch(function() {});
		}, 1);

		return viewNode;
	},

	handleSaveApply: null,
	handleSave: null,
	handleReset: null
});
