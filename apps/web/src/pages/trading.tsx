import React, { useState, useEffect } from 'react';
import {
  api,
  useApiQuery,
  formatIdr,
  formatUsd,
  getTradingMode,
  setTradingMode,
  getStrategyMode,
  setStrategyModeStorage,
} from '@/lib/api';
import { QueryState } from '@/components/QueryState';
import { BotActivityCard } from '@/components/BotActivityCard';
import { LucideIcon } from '@/components/LucideIcon';
import { StartBotModal, StartBotParams } from '@/components/StartBotModal';
import { ResetPaperModal } from '@/components/ResetPaperModal';
import { useUltrawide, toggleUltrawide } from '@/lib/useUltrawide';
const RELAY_OPTIONS = [
  { id: 'JITO_0SLOT', label: '⚡ Jito 0-Slot Bundle (Anti-MEV)', desc: 'Inklusi blok-0 langsung ke validator Jito' },
  { id: 'HELIUS_STAKED', label: '🚀 Helius Staked SwQoS', desc: 'Jalur RPC staked prioritas tinggi' },
  { id: 'BLOXROUTE', label: '🛡️ bloXroute Trader API', desc: 'Proteksi frontrun & sandwich optimal' },
  { id: 'MAINNET_STD', label: '🌐 Mainnet Standard RPC', desc: 'Tanpa biaya bribe tambahan' },
];

const BOT_STRATEGY_MODES = [
  {
    id: 'SAFE',
    badge: '🛡️ SAFE MODE',
    title: 'Safe (Konservatif)',
    subtitle: 'Token Lulus (Migrated) & Likuiditas Tinggi',
    desc: 'Hanya membeli koin Solana yang sudah lulus ke Raydium/PumpSwap dengan Likuiditas > $20K & Safety Score ≥ 82. Risiko rendah.',
    stats: 'Min Score: 82 • TP: +20% / SL: -8% • Speed: 4.0s',
    winrateBarClass: 'bg-emerald-400',
    winrateBadgeClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
    activeClass: 'border-emerald-500 bg-emerald-500/15 text-emerald-300 shadow-glow-emerald',
    badgeClass: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
  },
  {
    id: 'DEFAULT',
    badge: '⚖️ DEFAULT MODE',
    title: 'Default (Seimbang)',
    subtitle: 'Final Stretch & Migrated Pool',
    desc: 'Seimbang antara keamanan kontrak (Score ≥ 70) dan momentum orderflow 5m pada pool Final Stretch & Migrated Solana.',
    stats: 'Min Score: 70 • TP: +30% / SL: -10% • Speed: 3.0s',
    winrateBarClass: 'bg-cyan-400',
    winrateBadgeClass: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40',
    activeClass: 'border-cyan-500 bg-cyan-500/15 text-cyan-300',
    badgeClass: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40',
  },
  {
    id: 'AGGRESSIVE',
    badge: '🔥 AGRESIF (DEXSCREENER + GMGN)',
    title: 'Agresif (Khusus Koin Baru & Cepat)',
    subtitle: 'DexScreener Latest Profiles v1 + GMGN.ai Trench Radar',
    desc: 'Khusus menyergap meme coin BARU MUNCUL (Umur < 3 Jam, MCap < $500K) via DexScreener & GMGN.ai. Memblokir 100% koin lama (BONK, PEPE, WIF, POPCAT).',
    stats: 'Max Umur: 180m • Max MCap: $500K • Quick Scalp: +12% (TP +35% / SL -12%) • 2.0s',
    winrateBarClass: 'bg-amber-400',
    winrateBadgeClass: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
    activeClass: 'border-amber-500 bg-amber-500/15 text-amber-300',
    badgeClass: 'bg-amber-500/20 text-amber-300 border-amber-500/40',
  },
] as const;

const QUICK_SNIPE_PRESETS = [15000, 30000, 50000, 100000];

export default function TradingPage() {
  const isUltrawide = useUltrawide();
  const [selectedMode, setSelectedMode] = useState<'PAPER' | 'LIVE'>(() => getTradingMode());
  const botQuery = useApiQuery(() => api.getBotStatus(), []);
  const portfolioQuery = useApiQuery(() => api.getPortfolio(selectedMode), [selectedMode]);
  const walletsQuery = useApiQuery(() => api.getWallets(), []);
  const configQuery = useApiQuery(() => api.getSniperConfig(), []);
  const pulseQuery = useApiQuery(() => api.getPulse(), []);

  const [strategyMode, setStrategyMode] = useState<'SAFE' | 'DEFAULT' | 'AGGRESSIVE'>(() => getStrategyMode());
  const [actionError, setActionError] = useState<string>('');
  const [actionSuccess, setActionSuccess] = useState<string>('');

  // PumpSniper Terminal Config State (supports blank '' during typing so user can delete all characters)
  const [relayMode, setRelayMode] = useState<string>('JITO_0SLOT');
  const [jitoTip, setJitoTip] = useState<number | string>(0.005);
  const [slippage, setSlippage] = useState<number | string>(1.5);
  const [minBondingPct, setMinBondingPct] = useState<number | string>(15);
  const [maxDevHoldPct, setMaxDevHoldPct] = useState<number | string>(5);
  const [onlyNewCreations, setOnlyNewCreations] = useState<boolean>(false);
  const [maxTokenAgeMinutes, setMaxTokenAgeMinutes] = useState<number | string>(2880);
  const [maxMarketCapUsd, setMaxMarketCapUsd] = useState<number | string>(50000000);
  const [autoTpPct, setAutoTpPct] = useState<number | string>(25);
  const [autoSlPct, setAutoSlPct] = useState<number | string>(8);
  const [trailingStop, setTrailingStop] = useState<boolean>(true);
  const [trailingPct, setTrailingPct] = useState<number>(5);
  const [multiWalletRot, setMultiWalletRot] = useState<boolean>(true);
  const [snipeAmountIdr, setSnipeAmountIdr] = useState<number>(16300);
  const [snipeUsdInput, setSnipeUsdInput] = useState<string>('1.00');
  const [maxOpenPositions, setMaxOpenPositions] = useState<number | string>(5);
  const [showStartBotModal, setShowStartBotModal] = useState<boolean>(false);
  const [showResetPaperModal, setShowResetPaperModal] = useState<boolean>(false);
  const [terminalSymbol, setTerminalSymbol] = useState<string>('');
  const [terminalContract, setTerminalContract] = useState<string>('');
  const [terminalAmountIdr, setTerminalAmountIdr] = useState<number | string>(25000);
  const [isSniping, setIsSniping] = useState<boolean>(false);
  const [sellingKey, setSellingKey] = useState<string | null>(null);
  const [quickExitNotice, setQuickExitNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [copiedRadarCa, setCopiedRadarCa] = useState<string | null>(null);
  const [configTab, setConfigTab] = useState<'strategy' | 'pro'>('strategy');

  const handleCopyCa = (ca: string) => {
    if (typeof navigator !== 'undefined' && navigator.clipboard) {
      navigator.clipboard.writeText(ca);
      setCopiedRadarCa(ca);
      setTimeout(() => setCopiedRadarCa(null), 2500);
    }
  };

  const newCreationsList: any[] = pulseQuery.data?.new_creations || [];

  useEffect(() => {
    if (!terminalSymbol && newCreationsList.length > 0) {
      const freshest = newCreationsList[0];
      setTerminalSymbol(freshest.base_symbol || freshest.symbol || '');
      setTerminalContract(freshest.contract || '');
    }
  }, [newCreationsList, terminalSymbol]);

  useEffect(() => {
    if (botQuery.data?.status === 'running') {
      const srvMode = botQuery.data?.mode;
      if ((srvMode === 'LIVE' || srvMode === 'PAPER') && srvMode !== selectedMode) {
        setSelectedMode(srvMode);
        setTradingMode(srvMode);
      }
      const srvStrat = botQuery.data?.strategy_mode;
      if (srvStrat && ['SAFE', 'DEFAULT', 'AGGRESSIVE'].includes(srvStrat) && srvStrat !== strategyMode) {
        setStrategyMode(srvStrat);
        setStrategyModeStorage(srvStrat);
      }
    }
  }, [botQuery.data]);

  const configHydratedRef = React.useRef(false);

  useEffect(() => {
    if (configQuery.data && !configHydratedRef.current) {
      configHydratedRef.current = true;
      const c = configQuery.data;
      if (c.strategy_mode && ['SAFE', 'DEFAULT', 'AGGRESSIVE'].includes(c.strategy_mode)) {
        setStrategyMode(c.strategy_mode);
        setStrategyModeStorage(c.strategy_mode);
      }
      if (c.relay_mode) setRelayMode(c.relay_mode);
      if (c.jito_bribe_sol !== undefined) setJitoTip(Number(c.jito_bribe_sol));
      const slipVal = c.slippage_pct !== undefined ? c.slippage_pct : c.max_slippage_pct;
      if (slipVal !== undefined) setSlippage(Number(slipVal));
      if (c.min_bonding_curve_pct !== undefined) setMinBondingPct(Number(c.min_bonding_curve_pct));
      if (c.max_dev_holding_pct !== undefined) setMaxDevHoldPct(Number(c.max_dev_holding_pct));
      if (c.only_new_creations !== undefined) setOnlyNewCreations(Boolean(c.only_new_creations));
      if (c.max_token_age_minutes !== undefined) setMaxTokenAgeMinutes(Number(c.max_token_age_minutes));
      if (c.max_market_cap_usd !== undefined) setMaxMarketCapUsd(Number(c.max_market_cap_usd));
      if (c.auto_tp_pct !== undefined) setAutoTpPct(Number(c.auto_tp_pct));
      if (c.auto_sl_pct !== undefined) setAutoSlPct(Number(c.auto_sl_pct));
      if (c.trailing_stop_enabled !== undefined) setTrailingStop(Boolean(c.trailing_stop_enabled));
      if (c.trailing_stop_pct !== undefined) setTrailingPct(Number(c.trailing_stop_pct));
      if (c.multi_wallet_rotation !== undefined) setMultiWalletRot(Boolean(c.multi_wallet_rotation));
      const buyVal = c.buy_amount_idr !== undefined ? c.buy_amount_idr : c.snipe_amount_idr;
      if (buyVal !== undefined) setSnipeAmountIdr(Number(buyVal));
      if (c.buy_amount_usd !== undefined && Number(c.buy_amount_usd) > 0) {
        setSnipeUsdInput(String(Number(c.buy_amount_usd)));
      } else if (buyVal !== undefined) {
        const fxRate = portfolioQuery.data?.usd_idr || 16300;
        setSnipeUsdInput(String(Number((Number(buyVal) / fxRate).toFixed(2))));
      }
      if (c.max_open_positions !== undefined) setMaxOpenPositions(Number(c.max_open_positions));
    }
  }, [configQuery.data]);

  useEffect(() => {
    setSelectedMode(getTradingMode());
    const handler = (e: any) => {
      setSelectedMode(e.detail);
      walletsQuery.refetch();
      portfolioQuery.refetch();
      configQuery.refetch();
      botQuery.refetch();
    };
    const botHandler = () => {
      botQuery.refetch();
      configQuery.refetch();
    };
    const resetHandler = (e: any) => {
      if (e?.detail) portfolioQuery.setData(e.detail);
      else portfolioQuery.refetch();
      walletsQuery.refetch();
      configQuery.refetch();
      botQuery.refetch();
    };
    const tradeHandler = () => {
      botQuery.refetch();
      portfolioQuery.refetch();
      walletsQuery.refetch();
      configQuery.refetch();
    };
    window.addEventListener('sofia-mode-change', handler);
    window.addEventListener('sofia-bot-status-change', botHandler);
    window.addEventListener('sofia-paper-reset', resetHandler);
    window.addEventListener('sofia-bot-trade-executed', tradeHandler);

    // Real-time auto-refresh every 5 seconds so Winrate, Wallet & Terminal Positions stay 100% synced
    const rtInterval = setInterval(() => {
      portfolioQuery.refetch();
      walletsQuery.refetch();
      configQuery.refetch();
    }, 5000);

    return () => {
      clearInterval(rtInterval);
      window.removeEventListener('sofia-mode-change', handler);
      window.removeEventListener('sofia-bot-status-change', botHandler);
      window.removeEventListener('sofia-paper-reset', resetHandler);
      window.removeEventListener('sofia-bot-trade-executed', tradeHandler);
    };
  }, []);

  const isRunning = botQuery.data?.status === 'running';
  const isLive = selectedMode === 'LIVE';
  const usdIdr = portfolioQuery.data?.usd_idr || 18000;

  // --- 4 AUTO-SNIPER CARDS METRICS: EKUITAS, SALDO KAS, POSISI, PNL ---
  const allWallets: any[] = walletsQuery.data?.wallets || [];
  const liveWallets = allWallets.filter((w: any) => !w.name?.includes('Modal Paper'));
  const liveTradingWallets = liveWallets.filter((w: any) => w.gate === 'trading');

  // Real on-chain equity across all live Phantom wallets
  const liveWalletsEquityUsd = liveWallets.reduce((acc: number, w: any) => acc + (Number(w.balance_usd) || 0), 0);
  const liveWalletsEquityIdr = liveWallets.reduce((acc: number, w: any) => acc + (Number(w.balance_idr) || 0), 0);

  // Available cash in Hot Wallet Trading (ready to snipe)
  const liveCashUsd = liveTradingWallets.reduce((acc: number, w: any) => acc + (Number(w.balance_usd) || 0), 0);
  const liveCashIdr = liveTradingWallets.reduce((acc: number, w: any) => acc + (Number(w.balance_idr) || 0), 0);

  // Separate USDC (Kas Trading) & Gas Fee (SOL on-chain)
  const primaryLiveTradingWallet = liveTradingWallets[0];
  const liveUsdcBal = primaryLiveTradingWallet?.usdc_balance ?? (
    (primaryLiveTradingWallet?.spl_tokens || []).find((t: any) => t.symbol === 'USDC' || t.mint === 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v')?.amount || 0
  );
  const liveUsdcUsd = primaryLiveTradingWallet?.usdc_usd ?? liveUsdcBal;
  const liveUsdcIdr = primaryLiveTradingWallet?.usdc_idr ?? (liveUsdcUsd * usdIdr);

  const liveGasBal = primaryLiveTradingWallet?.gas_fee_balance ?? (Number(primaryLiveTradingWallet?.balance) || 0);
  const liveGasToken = primaryLiveTradingWallet?.gas_fee_token || primaryLiveTradingWallet?.token || 'SOL';
  const liveGasUsd = primaryLiveTradingWallet?.gas_fee_usd ?? Math.max(0, (Number(primaryLiveTradingWallet?.balance_usd) || 0) - liveUsdcUsd);
  const liveGasIdr = primaryLiveTradingWallet?.gas_fee_idr ?? (liveGasUsd * usdIdr);

  const d = portfolioQuery.data;
  const paperInitialIdr = Number(d?.paper_initial_idr) || 150000;
  const paperInitialUsd = Number(d?.paper_initial_usd) || (paperInitialIdr / usdIdr);
  const paperCashUsd = Number(d?.paper_cash_usd) || paperInitialUsd;
  const paperCashIdr = Number(d?.paper_cash_idr) || paperInitialIdr;
  const holdingsList: any[] = portfolioQuery.data?.holdings || [];
  const holdingsCount = holdingsList.length;
  const holdingsValUsd = Number(portfolioQuery.data?.net_holdings_value_usd || portfolioQuery.data?.total_value) || 0;
  const holdingsValIdr = Number(portfolioQuery.data?.net_holdings_value_idr || portfolioQuery.data?.total_value_idr) || 0;
  const displayMaxSlots = Number(maxOpenPositions) || Number(configQuery.data?.max_open_positions) || 5;

  // Active Total Equity: In LIVE = Real On-Chain Wallets + Holdings; In PAPER = Paper Cash + Holdings
  const activeEquityUsd = isLive
    ? (liveWalletsEquityUsd + holdingsValUsd)
    : (Number(portfolioQuery.data?.total_equity_usd) || (paperCashUsd + holdingsValUsd));
  const activeEquityIdr = isLive
    ? (liveWalletsEquityIdr + holdingsValIdr)
    : (Number(portfolioQuery.data?.total_equity_idr) || (paperCashIdr + holdingsValIdr));

  // Active Cash Available
  const activeCashUsd = isLive ? liveCashUsd : paperCashUsd;
  const activeCashIdr = isLive ? liveCashIdr : paperCashIdr;

  // PnL metrics
  const unrealizedPnlUsd = Number(portfolioQuery.data?.unrealized_pnl) || 0;
  const unrealizedPnlIdr = Number(portfolioQuery.data?.unrealized_pnl_idr) || 0;
  const unrealizedPnlPct = Number(portfolioQuery.data?.unrealized_pnl_pct) || 0;
  const pnlIsPositive = unrealizedPnlIdr >= 0;

  const handleToggleSwitch = () => {
    if (isRunning) {
      setActionError(
        '🔒 Mode PAPER / LIVE tidak dapat diubah selama Bot sedang berjalan. Silakan klik "⏹ HENTIKAN BOT SEKARANG" terlebih dahulu.'
      );
      return;
    }
    const next = selectedMode === 'PAPER' ? 'LIVE' : 'PAPER';
    setSelectedMode(next);
    setTradingMode(next);
    setActionError('');
    setActionSuccess('');
  };

  const handleSelectStrategyMode = async (newStrat: 'SAFE' | 'DEFAULT' | 'AGGRESSIVE') => {
    if (isRunning && newStrat !== strategyMode) {
      setActionError(
        `🔒 Mode Strategi (${strategyMode}) terkunci selama Bot sedang berjalan. Silakan klik "⏹ HENTIKAN BOT SEKARANG" terlebih dahulu jika ingin berpindah mode.`
      );
      return;
    }
    setStrategyMode(newStrat);
    setStrategyModeStorage(newStrat);
    setActionError('');
    setActionSuccess('');
    if (newStrat === 'AGGRESSIVE' && newCreationsList.length > 0) {
      setTerminalSymbol(newCreationsList[0].base_symbol || newCreationsList[0].symbol);
      setTerminalContract(newCreationsList[0].contract || '');
    }
    try {
      const curBuyUsd = Math.max(0.1, Number(snipeUsdInput) || Number((snipeAmountIdr / usdIdr).toFixed(2)) || 1.0);
      const curMaxPos = Math.max(1, Number(maxOpenPositions) || 5);
      const curSlip = Math.max(0.1, Number(slippage) || 1.2);
      const updated = await api.updateSniperConfig({
        strategy_mode: newStrat,
        apply_preset: true,
        buy_amount_usd: curBuyUsd,
        buy_amount_idr: Math.round(curBuyUsd * usdIdr),
        snipe_amount_idr: Math.round(curBuyUsd * usdIdr),
        max_open_positions: curMaxPos,
        slippage_pct: curSlip,
        max_slippage_pct: curSlip,
      });
      if (updated) {
        setRelayMode(updated.relay_mode || 'JITO_0SLOT');
        setJitoTip(Number(updated.jito_bribe_sol || 0.005));
        setSlippage(Number(updated.slippage_pct || curSlip));
        setMinBondingPct(Number(updated.min_bonding_curve_pct || 15));
        setMaxDevHoldPct(Number(updated.max_dev_holding_pct || 10));
        setOnlyNewCreations(Boolean(updated.only_new_creations));
        setMaxTokenAgeMinutes(Number(updated.max_token_age_minutes || 180));
        setMaxMarketCapUsd(Number(updated.max_market_cap_usd || 500000));
        setAutoTpPct(Number(updated.auto_tp_pct || 20));
        setAutoSlPct(Number(updated.auto_sl_pct || 8));
        setTrailingStop(Boolean(updated.trailing_stop_enabled));
        setTrailingPct(Number(updated.trailing_stop_pct || 5));
        const newBuyUsd = Number(updated.buy_amount_usd || curBuyUsd);
        setSnipeUsdInput(String(newBuyUsd));
        setSnipeAmountIdr(Math.round(newBuyUsd * usdIdr));
        setMaxOpenPositions(Number(updated.max_open_positions || curMaxPos));
      }
      setActionSuccess(
        newStrat === 'AGGRESSIVE'
          ? '🔥 Mode AGRESIF (DexScreener + GMGN.ai) diaktifkan! Koin lama (BONK/PEPE/WIF) diblokir 100%. Bot kini hanya menyergap koin meme BARU MUNCUL (< 180 menit, MCap < $500K) & menjual otomatis koin lama jika ada di portofolio.'
          : newStrat === 'SAFE'
          ? '🛡️ Mode SAFE diaktifkan! Bot hanya membeli token yang sudah lulus (Migrated) dengan Likuiditas > $20K & Safety Score ≥ 82.'
          : '⚖️ Mode DEFAULT diaktifkan! Bot berjalan seimbang pada pool Final Stretch & Migrated.'
      );
      configQuery.refetch();
      botQuery.refetch();
      pulseQuery.refetch();
    } catch (err: any) {
      setActionError(err?.message || 'Gagal mengubah mode strategi bot');
    }
  };

  const handlePowerButton = async () => {
    setActionError('');
    setActionSuccess('');
    if (isRunning) {
      try {
        await api.stopBot();
        setActionSuccess('⏹ Mesin PumpSniper Bot berhasil dihentikan.');
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('sofia-bot-status-change', { detail: { running: false } }));
        }
        botQuery.refetch();
      } catch (err: unknown) {
        if (err instanceof Error) {
          setActionError(err.message);
        } else {
          setActionError('Gagal menghentikan bot.');
        }
      }
    } else {
      setShowStartBotModal(true);
    }
  };

  const handleEmergencyKill = async () => {
    if (!window.confirm('🚨 PERINGATAN DARURAT: Anda yakin ingin menghentikan SEMUA operasi bot seketika dan mencabut izin live trading?')) {
      return;
    }
    setActionError('');
    setActionSuccess('');
    try {
      await api.emergencyKillBot(false);
      setActionSuccess('🚨 TOMBOL DARURAT DIAKTIFKAN: Bot dihentikan seketika dan izin live trading dibekukan!');
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('sofia-bot-status-change', { detail: { running: false } }));
      }
      botQuery.refetch();
    } catch (err: unknown) {
      setActionError(err instanceof Error ? err.message : 'Gagal mengeksekusi tombol darurat.');
    }
  };

  const handleConfirmStartBot = async (params: StartBotParams) => {
    setActionError('');
    setActionSuccess('');
    await api.startBot(selectedMode, strategyMode, {
      buy_amount_usd: params.buy_amount_usd,
      max_open_positions: params.max_open_positions,
      slippage_pct: params.slippage_pct,
    });
    setSnipeUsdInput(String(params.buy_amount_usd));
    setSnipeAmountIdr(Math.round(params.buy_amount_usd * usdIdr));
    setMaxOpenPositions(params.max_open_positions);
    setSlippage(params.slippage_pct);
    setActionSuccess(
      selectedMode === 'PAPER'
        ? `🟢 Mesin PumpSniper Bot berjalan dalam Mode PAPER • $${params.buy_amount_usd.toFixed(2)}/trade • Maks ${params.max_open_positions} posisi • Slip ${params.slippage_pct}%.`
        : `🔴 Mesin PumpSniper Bot berjalan dalam Mode LIVE ON-CHAIN • $${params.buy_amount_usd.toFixed(2)}/trade • Maks ${params.max_open_positions} posisi • Slip ${params.slippage_pct}% (${relayMode})!`
    );
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('sofia-bot-status-change', { detail: { running: true } }));
    }
    botQuery.refetch();
    configQuery.refetch();
  };

  const handleConfirmResetPaper = async (initialUsd: number) => {
    setActionError('');
    setActionSuccess('');
    try {
      const freshOverview = await api.resetPaperAccount({ initial_capital_usd: initialUsd });
      portfolioQuery.setData(freshOverview);
      await walletsQuery.refetch();
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('sofia-paper-reset', { detail: freshOverview }));
      }
      setActionSuccess(
        `🔄 Modal awal Paper berhasil diatur ke $${initialUsd.toLocaleString()} (≈ ${formatIdr(initialUsd * usdIdr)}). Portofolio simulasi telah diatur ulang!`
      );
    } catch (err: unknown) {
      if (err instanceof Error) {
        setActionError(err.message);
      } else {
        setActionError('Gagal mereset modal simulasi.');
      }
    }
  };
  const syncQuickParamsSilently = async (overrideUsd?: number, overrideMaxPos?: number, overrideSlip?: number) => {
    const numUsd = overrideUsd ?? (Number(snipeUsdInput) || Number((snipeAmountIdr / usdIdr).toFixed(2)) || 1.0);
    const numPos = overrideMaxPos ?? (Number(maxOpenPositions) || 5);
    const numSlip = overrideSlip ?? (Number(slippage) || 1.5);
    if (numUsd <= 0 || numPos < 1 || numSlip <= 0) return;
    try {
      await api.updateSniperConfig({
        buy_amount_usd: Number(numUsd.toFixed(4)),
        buy_amount_idr: Math.round(numUsd * usdIdr),
        snipe_amount_idr: Math.round(numUsd * usdIdr),
        max_open_positions: Math.round(numPos),
        slippage_pct: numSlip,
        max_slippage_pct: numSlip,
      });
      configQuery.refetch();
      portfolioQuery.refetch();
    } catch {
      // ignore silent sync error
    }
  };

  const handleSaveConfig = async () => {
    setActionError('');
    setActionSuccess('');
    const numUsd = Math.max(0.1, Number(snipeUsdInput) || Number((snipeAmountIdr / usdIdr).toFixed(2)) || 1.0);
    const numIdr = Math.round(numUsd * usdIdr);
    const numPos = Math.max(1, Math.round(Number(maxOpenPositions) || 5));
    const numSlip = Math.max(0.1, Number(slippage) || 1.5);
    const numJito = Math.max(0.0001, Number(jitoTip) || 0.001);
    const numBond = Math.max(0, Number(minBondingPct) || 15);
    const numDev = Math.max(1, Number(maxDevHoldPct) || 10);
    const numAge = Math.max(1, Number(maxTokenAgeMinutes) || 180);
    const numMcap = Math.max(1000, Number(maxMarketCapUsd) || 500000);
    const numTp = Math.max(1, Number(autoTpPct) || 15);
    const numSl = Math.max(1, Number(autoSlPct) || 8);
    setSnipeUsdInput(String(numUsd));
    setSnipeAmountIdr(numIdr);
    setMaxOpenPositions(numPos);
    setSlippage(numSlip);
    try {
      await api.updateSniperConfig({
        strategy_mode: strategyMode,
        apply_preset: false,
        relay_mode: relayMode,
        jito_bribe_sol: numJito,
        slippage_pct: numSlip,
        max_slippage_pct: numSlip,
        min_bonding_curve_pct: numBond,
        max_dev_holding_pct: numDev,
        only_new_creations: onlyNewCreations,
        max_token_age_minutes: numAge,
        max_market_cap_usd: numMcap,
        auto_tp_pct: numTp,
        auto_sl_pct: numSl,
        trailing_stop_enabled: trailingStop,
        trailing_stop_pct: trailingPct,
        multi_wallet_rotation: multiWalletRot,
        buy_amount_idr: numIdr,
        snipe_amount_idr: numIdr,
        buy_amount_usd: Number(numUsd.toFixed(4)),
        max_open_positions: numPos,
      });
      setActionSuccess(
        `✅ Konfigurasi [${strategyMode}] tersimpan! $${numUsd.toFixed(2)}/trade • Maks ${numPos} posisi • Slip ${numSlip}%`
      );
      configQuery.refetch();
      portfolioQuery.refetch();
    } catch (err: any) {
      setActionError(err?.message || 'Gagal menyimpan konfigurasi');
    }
  };

  const handleTerminalSnipe = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!terminalSymbol.trim() && !terminalContract.trim()) return;
    setActionError('');
    setActionSuccess('');
    setIsSniping(true);
    try {
      const res = await api.snipeToken({
        symbol: terminalSymbol.trim() || terminalContract.trim(),
        contract: terminalContract.trim() || undefined,
        amount_idr: Number(terminalAmountIdr) || 25000,
        slippage_pct: Number(slippage) || 1.5,
        priority_fee_sol: Number(jitoTip) || 0.005,
        anti_mev: relayMode !== 'MAINNET_STD',
        force_unsafe: strategyMode === 'AGGRESSIVE',
        block_legacy_tokens: strategyMode === 'AGGRESSIVE',
        mode: selectedMode,
      });
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('sofia-bot-trade-executed', { detail: res }));
      }
      setActionSuccess(
        `⚡ [${res.mode}] 1-Click Snipe sukses! Beli ${Number(res.quantity || 0).toLocaleString()} ${res.symbol} (${
          res.launchpad || 'DEX'
        } • Umur ${res.age || 'baru'}) @ ${formatUsd(res.entry_price)} (${formatIdr(res.entry_price_idr)}) senilai ${formatIdr(
          res.amount_idr
        )}${res.tx_hash ? ` • Tx: ${String(res.tx_hash).slice(0, 16)}...` : ''}`
      );
      portfolioQuery.refetch();
      walletsQuery.refetch();
    } catch (err: any) {
      setActionError(err?.message || 'Gagal mengeksekusi 1-Click Snipe');
    } finally {
      setIsSniping(false);
    }
  };

  const handleQuickSell = async (symbol: string, pct: number) => {
    setActionError('');
    setActionSuccess('');
    setQuickExitNotice(null);
    const key = `${symbol}-${pct}`;
    setSellingKey(key);
    try {
      const res = await api.sellHolding(symbol, pct, selectedMode);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('sofia-bot-trade-executed', { detail: res }));
      }
      const msg =
        res.status === 'cleared'
          ? `✅ Posisi ${symbol} telah dibersihkan (saldo on-chain 0).`
          : `✅ [${res.mode || selectedMode}] Quick Exit ${pct}% ${res.symbol} berhasil @ ${formatUsd(
              res.sell_price_usd
            )} • Realized PnL: ${res.realized_pnl_idr >= 0 ? '+' : ''}${formatIdr(res.realized_pnl_idr)}${
              res.tx_hash ? ` • Tx: ${String(res.tx_hash).slice(0, 14)}...` : ''
            }`;
      setActionSuccess(msg);
      setQuickExitNotice({ type: 'ok', text: msg });
      await portfolioQuery.refetch();
      await walletsQuery.refetch();
      await configQuery.refetch();
    } catch (err: any) {
      const errMsg = err?.message || 'Gagal menjual posisi';
      setActionError(errMsg);
      setQuickExitNotice({ type: 'err', text: `⚠️ Quick Exit gagal: ${errMsg}` });
    } finally {
      setSellingKey(null);
    }
  };

  const handlePanicSellAll = async () => {
    setActionError('');
    setActionSuccess('');
    setQuickExitNotice(null);
    setSellingKey('PANIC_ALL');
    try {
      const res = await api.panicSellAll(selectedMode);
      if (typeof window !== 'undefined') {
        window.dispatchEvent(new CustomEvent('sofia-bot-trade-executed', { detail: res }));
      }
      const msg = `🚨 [${res.mode || selectedMode}] PANIC SELL ALL selesai! ${res.positions_closed} posisi ditutup • Total Realized PnL: ${
        res.total_realized_pnl_idr >= 0 ? '+' : ''
      }${formatIdr(res.total_realized_pnl_idr)} (${formatUsd(res.total_realized_pnl_usd)})`;
      setActionSuccess(msg);
      setQuickExitNotice({ type: 'ok', text: msg });
      await portfolioQuery.refetch();
      await walletsQuery.refetch();
      await configQuery.refetch();
    } catch (err: any) {
      const errMsg = err?.message || 'Gagal mengeksekusi Panic Sell All';
      setActionError(errMsg);
      setQuickExitNotice({ type: 'err', text: `⚠️ Panic Sell gagal: ${errMsg}` });
    } finally {
      setSellingKey(null);
    }
  };

  const holdings: any[] = portfolioQuery.data?.holdings || [];

  return (
    <div className="space-y-3">
      {/* Compact Sticky Command Bar */}
      <div className="sticky top-2 z-20 px-4 py-3 rounded-xl bg-obsidian-900/95 backdrop-blur border border-obsidian-700/80 shadow-lg space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {/* Left: Title + Live Status + Mode & Strategy Pills */}
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                  isRunning ? 'bg-emerald-400 animate-ping' : 'bg-slate-500'
                }`}
              />
              <h1 className="text-sm font-extrabold text-slate-100 uppercase tracking-wide font-mono">
                🎯 PumpSniper Pro Terminal
              </h1>
              <span className="px-2 py-0.5 text-[10px] font-mono rounded bg-cyan-500/15 text-cyan-300 border border-cyan-500/30">
                {relayMode}
              </span>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-mono font-bold border ${
                  selectedMode === 'PAPER'
                    ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    : 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                }`}
              >
                {botQuery.data?.status?.toUpperCase() || 'IDLE'} • {selectedMode}
              </span>
              <span
                className={`px-2 py-0.5 rounded text-[10px] font-mono font-extrabold border ${
                  strategyMode === 'AGGRESSIVE'
                    ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                    : strategyMode === 'SAFE'
                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                    : 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40'
                }`}
              >
                {strategyMode}
              </span>
              {isRunning && (
                <span
                  className="px-2 py-0.5 rounded text-[10px] font-mono font-bold bg-emerald-500/15 text-emerald-300 border border-emerald-500/35"
                  title="Mesin Auto-Sniper berjalan mandiri di server 24/7. Menutup browser atau logout tidak akan menghentikan bot."
                >
                  🛡️ 24/7 Server Daemon
                </span>
              )}
            </div>
            <div className="text-[11px] font-mono text-slate-400">
              {selectedMode === 'PAPER' ? (
                <span>
                  🟢 <strong>Mode PAPER:</strong> Harga market DexScreener Live • Kas Simulasi:{' '}
                  <strong className="text-emerald-400">
                    {formatUsd(portfolioQuery.data?.paper_cash_usd)} (≈ {formatIdr(portfolioQuery.data?.paper_cash_idr)})
                  </strong>
                </span>
              ) : (
                <span className="text-cyan-300">
                  🔴 <strong>Mode LIVE ON-CHAIN:</strong> Hot Wallet + Jurnal Neonbase • Saldo Siap DEX:{' '}
                  <strong className="text-emerald-400">
                    {formatUsd(liveCashUsd)} (≈ {formatIdr(liveCashIdr)})
                  </strong>
                </span>
              )}
            </div>
          </div>

          {/* Right: Mode Switch + Power Button + Emergency Kill */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-2 bg-obsidian-950 border border-obsidian-700 px-2.5 py-1.5 rounded-lg font-mono text-[11px]">
              <span className={`font-bold ${selectedMode === 'PAPER' ? 'text-emerald-400' : 'text-slate-500'}`}>
                PAPER
              </span>
              <button
                type="button"
                role="switch"
                aria-checked={selectedMode === 'LIVE'}
                onClick={handleToggleSwitch}
                className={`relative inline-flex h-5 w-10 items-center rounded-full transition-colors ${
                  selectedMode === 'LIVE' ? 'bg-rose-600' : 'bg-emerald-500'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-obsidian-950 transition-transform ${
                    selectedMode === 'LIVE' ? 'translate-x-5' : 'translate-x-1'
                  }`}
                />
              </button>
              <span className={`font-bold ${selectedMode === 'LIVE' ? 'text-rose-400' : 'text-slate-500'}`}>
                LIVE
              </span>
            </div>

            <button
              type="button"
              onClick={handlePowerButton}
              className={`px-3.5 py-1.5 rounded-lg font-mono font-extrabold text-xs transition ${
                isRunning
                  ? 'bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 border border-rose-500/40 shadow-glow-rose'
                  : 'bg-emerald-500 hover:bg-emerald-400 text-obsidian-950 shadow-glow-emerald'
              }`}
            >
              {isRunning ? '⏹ HENTIKAN BOT SEKARANG' : `▶️ JALANKAN BOT (${selectedMode})`}
            </button>

            <button
              type="button"
              onClick={handleEmergencyKill}
              title="Hentikan bot seketika dan bekukan izin trading live"
              className="px-2.5 py-1.5 rounded-lg font-mono font-extrabold text-xs transition bg-red-950/80 hover:bg-red-900 text-red-200 border border-red-600/60 shadow-glow-rose flex items-center gap-1"
            >
              <LucideIcon name="alert-triangle" className="w-3.5 h-3.5 text-red-400" />
              🚨 DARURAT
            </button>
          </div>
        </div>
      </div>

      {actionSuccess && (
        <div className="p-3 rounded-lg bg-emerald-950/60 border border-emerald-500/40 text-emerald-200 text-xs font-mono">
          {actionSuccess}
        </div>
      )}
      {actionError && (
        <div className="p-3 rounded-lg bg-rose-950/60 border border-rose-800 text-rose-200 text-xs font-mono">
          ⚠️ {actionError}
        </div>
      )}

      <QueryState isLoading={botQuery.isLoading} isError={botQuery.isError} error={botQuery.error}>
        {(() => {
          const snipeBarBlock = (
            <form
              onSubmit={handleTerminalSnipe}
              className="p-3.5 rounded-xl bg-obsidian-900 border border-emerald-500/30 shadow-md space-y-2.5 font-mono text-xs"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="px-2 py-0.5 rounded bg-emerald-500/20 text-emerald-300 font-extrabold text-[10px] border border-emerald-500/30">
                  ⚡ 1-CLICK TERMINAL SNIPE
                </span>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[10px] text-slate-400">Nominal:</span>
                  {QUICK_SNIPE_PRESETS.map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setTerminalAmountIdr(amt)}
                      className={`px-2 py-0.5 rounded text-[10px] font-bold transition ${
                        terminalAmountIdr === amt
                          ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                          : 'bg-obsidian-950 text-slate-400 border border-obsidian-800 hover:text-white'
                      }`}
                    >
                      {formatIdr(amt)}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <input
                  type="text"
                  value={terminalSymbol}
                  onChange={(e) => {
                    setTerminalSymbol(e.target.value);
                    setTerminalContract('');
                  }}
                  placeholder="Paste Mint CA / Simbol Koin Baru DexScreener & GMGN..."
                  className="flex-1 min-w-[200px] px-3 py-2 rounded-lg bg-obsidian-950 border border-obsidian-700 text-white font-bold focus:outline-none focus:border-emerald-500"
                />
                {terminalContract && (
                  <span className="text-[10px] text-amber-300 bg-amber-500/10 border border-amber-500/30 px-2 py-1.5 rounded-lg">
                    CA: {terminalContract.slice(0, 6)}...{terminalContract.slice(-4)}
                  </span>
                )}
                <input
                  type="number"
                  step="5000"
                  value={terminalAmountIdr}
                  onChange={(e) => setTerminalAmountIdr(e.target.value === '' ? '' : Number(e.target.value))}
                  placeholder="25000"
                  className="w-28 px-2.5 py-2 rounded-lg bg-obsidian-950 border border-obsidian-700 text-emerald-400 font-bold"
                />
                <button
                  type="submit"
                  disabled={isSniping}
                  className={`px-4 py-2 rounded-lg font-extrabold text-xs transition shrink-0 ${
                    isLive
                      ? 'bg-rose-600 hover:bg-rose-500 text-white shadow-glow-rose'
                      : 'bg-emerald-500 hover:bg-emerald-400 text-obsidian-950 shadow-glow-emerald'
                  }`}
                >
                  {isSniping ? '⏳ Mengeksekusi...' : `⚡ SNIPE [${selectedMode}]`}
                </button>
              </div>
            </form>
          );

          const positionsBlock = (
            <div className="p-4 rounded-xl bg-obsidian-900 border border-obsidian-700/80 space-y-3 shadow-lg">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-obsidian-800 pb-2.5">
                <div className="flex items-center gap-2">
                  <LucideIcon name="activity" className="w-4 h-4 text-emerald-400" />
                  <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-100 font-mono">
                    Posisi Aktif di Terminal ({holdings.length} Koin)
                  </h2>
                </div>
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-obsidian-950 border border-obsidian-700 text-cyan-300 font-mono text-[10px] font-bold">
                    {holdings.length}/{displayMaxSlots} SLOT
                  </span>
                  {holdings.length > 0 && (
                    <button
                      type="button"
                      disabled={!!sellingKey}
                      onClick={handlePanicSellAll}
                      className="px-3 py-1 rounded-lg bg-rose-600 hover:bg-rose-500 disabled:opacity-60 text-white font-mono font-extrabold text-[11px] shadow-glow-rose transition"
                    >
                      {sellingKey === 'PANIC_ALL' ? '⏳ MELIKUIDASI...' : '🚨 PANIC SELL ALL'}
                    </button>
                  )}
                </div>
              </div>

              {quickExitNotice && (
                <div
                  className={`px-3.5 py-2 rounded-lg text-xs font-mono flex items-center justify-between border ${
                    quickExitNotice.type === 'ok'
                      ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                      : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                  }`}
                >
                  <span>{quickExitNotice.text}</span>
                  <button
                    type="button"
                    onClick={() => setQuickExitNotice(null)}
                    className="ml-2 text-slate-400 hover:text-white"
                  >
                    ✕
                  </button>
                </div>
              )}

              {holdings.length === 0 ? (
                <div className="p-5 rounded-xl bg-obsidian-950/90 border border-obsidian-800/80 text-center space-y-2 font-mono">
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-obsidian-900 border border-obsidian-700 text-[10px] text-slate-300">
                    <span className="w-1.5 h-1.5 rounded-full bg-cyan-400 animate-pulse" />
                    <span>Standby Monitor • 0 dari {displayMaxSlots} Slot Terbuka</span>
                  </div>
                  <p className="text-xs text-slate-400 leading-relaxed max-w-md mx-auto">
                    Belum ada posisi terbuka. Gunakan <strong>⚡ 1-Click Terminal Snipe</strong> di atas atau nyalakan{' '}
                    <strong>Auto-Sniper Bot</strong> untuk membeli koin potensial secara otomatis.
                  </p>
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs font-mono">
                    <thead className="bg-obsidian-950 text-slate-400 border-b border-obsidian-800 text-[10px] uppercase">
                      <tr>
                        <th className="p-2.5">Token</th>
                        <th className="p-2.5">Qty</th>
                        <th className="p-2.5">Entry</th>
                        <th className="p-2.5">Harga Live</th>
                        <th className="p-2.5">Nilai Posisi</th>
                        <th className="p-2.5">Floating PnL</th>
                        <th className="p-2.5 text-right">Quick Exit ({selectedMode})</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-obsidian-800/60">
                      {holdings.map((h: any) => (
                        <tr key={h.symbol} className="hover:bg-obsidian-850/60">
                          <td className="p-2.5 font-extrabold text-white">${h.symbol}</td>
                          <td className="p-2.5 text-slate-300">{Number(h.quantity).toLocaleString()}</td>
                          <td className="p-2.5 text-slate-300">{formatUsd(h.avg_entry_price)}</td>
                          <td className="p-2.5 text-cyan-300 font-bold">{formatUsd(h.current_price)}</td>
                          <td className="p-2.5">
                            <div className="font-bold text-white">{formatUsd(h.value)}</div>
                            <div className="text-[10px] text-slate-400">≈ {formatIdr(h.value * usdIdr)}</div>
                          </td>
                          <td className="p-2.5">
                            <div className={`font-bold ${h.pnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                              {h.pnl >= 0 ? '+' : ''}
                              {formatUsd(h.pnl)} ({h.pnl >= 0 ? '+' : ''}{h.pnl_pct}%)
                            </div>
                            <div className={`text-[10px] font-semibold ${h.pnl >= 0 ? 'text-emerald-400/90' : 'text-rose-400/90'}`}>
                              {h.pnl >= 0 ? '+' : ''}
                              {formatIdr(h.pnl_idr ?? h.pnl * usdIdr)}
                            </div>
                          </td>
                          <td className="p-2.5 text-right">
                            <div className="inline-flex gap-1">
                              {[25, 50, 100].map((pct) => {
                                const isThisSelling = sellingKey === `${h.symbol}-${pct}`;
                                return (
                                  <button
                                    key={pct}
                                    type="button"
                                    disabled={!!sellingKey}
                                    onClick={() => handleQuickSell(h.symbol, pct)}
                                    className={`px-2 py-1 rounded font-bold text-[10px] transition disabled:opacity-60 ${
                                      pct === 100
                                        ? 'bg-rose-600 hover:bg-rose-500 text-white'
                                        : 'bg-obsidian-800 hover:bg-obsidian-700 text-rose-300 border border-rose-500/30'
                                    }`}
                                  >
                                    {isThisSelling ? '⏳...' : `Jual ${pct}%`}
                                  </button>
                                );
                              })}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );

          const radarBlock = (
            <div className="p-4 rounded-xl bg-obsidian-900 border border-amber-500/30 space-y-3 font-mono text-xs shadow-md">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-obsidian-800 pb-2.5">
                <div className="flex items-center gap-2">
                  <span className="px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40 font-extrabold text-[10px]">
                    🔥 DEXSCREENER + GMGN.AI RADAR
                  </span>
                  <span className="text-[11px] text-slate-400 hidden sm:inline">
                    Koin baru &lt; 3 jam
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => pulseQuery.refetch()}
                  className="px-2.5 py-1 rounded-lg bg-obsidian-950 hover:bg-obsidian-800 border border-obsidian-700 text-cyan-300 text-[10px] font-bold transition"
                >
                  🔄 Refresh Radar
                </button>
              </div>

              {newCreationsList.length === 0 ? (
                <div className="text-[11px] text-slate-400 py-2">
                  Memuat daftar meme coin yang baru rilis dari DexScreener Token Profiles v1 &amp; GMGN.ai...
                </div>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {newCreationsList.slice(0, 4).map((tok: any) => {
                    const isPicked =
                      terminalSymbol === tok.base_symbol ||
                      terminalSymbol === tok.symbol ||
                      (tok.contract && terminalContract === tok.contract);
                    return (
                      <div
                        key={tok.contract || tok.symbol}
                        className={`p-3 rounded-lg border transition flex flex-col justify-between gap-2 ${
                          isPicked
                            ? 'bg-amber-500/15 border-amber-500/60'
                            : 'bg-obsidian-950 border-obsidian-800 hover:border-obsidian-700'
                        }`}
                      >
                        <div>
                          <div className="flex items-center justify-between gap-1">
                            <span className="font-extrabold text-white text-xs truncate">{tok.symbol}</span>
                            <span className="px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300 text-[9px] font-bold shrink-0">
                              Umur {tok.age}
                            </span>
                          </div>
                          <div className="text-[10px] text-slate-400 flex items-center justify-between mt-1">
                            <span>{tok.launchpad}</span>
                            <span className="text-amber-300 font-bold">
                              MCap ${(Number(tok.market_cap || 0) / 1000).toFixed(1)}K
                            </span>
                          </div>
                          {tok.contract && (
                            <div className="flex items-center justify-between text-[9px] text-slate-400 mt-1.5 bg-obsidian-900 px-2 py-1 rounded border border-obsidian-800 font-mono">
                              <span title={tok.contract} className="truncate max-w-[130px]">
                                CA: {tok.contract.slice(0, 4)}...{tok.contract.slice(-4)}
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  handleCopyCa(tok.contract);
                                }}
                                className="text-[9px] text-cyan-300 hover:text-white font-bold ml-1 transition"
                                title="Salin Mint Contract (CA)"
                              >
                                {copiedRadarCa === tok.contract ? '✓ Disalin' : '📋 Salin'}
                              </button>
                            </div>
                          )}
                        </div>

                        <div className="flex items-center justify-between gap-1 pt-1.5 border-t border-obsidian-800/80 text-[9px]">
                          <div className="flex items-center gap-2">
                            {tok.gmgn_url && (
                              <a
                                href={tok.gmgn_url}
                                target="_blank"
                                rel="noreferrer"
                                className="text-emerald-400 hover:underline font-bold"
                              >
                                GMGN.ai ↗
                              </a>
                            )}
                            {tok.dex_url && (
                              <a
                                href={tok.dex_url}
                                target="_blank"
                                rel="noreferrer"
                                className="text-cyan-400 hover:underline"
                              >
                                DexScreener ↗
                              </a>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              setTerminalSymbol(tok.base_symbol || tok.symbol);
                              setTerminalContract(tok.contract || '');
                            }}
                            className="px-2.5 py-1 rounded bg-amber-500 hover:bg-amber-400 text-obsidian-950 font-extrabold transition"
                          >
                            Pilih Target
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          );

          const configPanelBlock = (
            <div className="p-4 rounded-xl bg-obsidian-900 border border-obsidian-700/80 space-y-4 shadow-lg">
              {/* Tab Switcher */}
              <div className="flex items-center justify-between gap-2 border-b border-obsidian-800 pb-3">
                <div className="flex items-center gap-1.5 bg-obsidian-950 p-1 rounded-lg border border-obsidian-800 font-mono text-[11px]">
                  <button
                    type="button"
                    onClick={() => setConfigTab('strategy')}
                    className={`px-3 py-1.5 rounded-md font-bold transition ${
                      configTab === 'strategy'
                        ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    🎯 Strategi &amp; Modal
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfigTab('pro')}
                    className={`px-3 py-1.5 rounded-md font-bold transition ${
                      configTab === 'pro'
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    🛠️ Filter Pro &amp; TP/SL
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleSaveConfig}
                  className="px-3 py-1.5 rounded-lg bg-cyan-500/20 hover:bg-cyan-500 text-cyan-300 hover:text-obsidian-950 border border-cyan-500/40 font-mono font-extrabold text-[11px] transition"
                >
                  💾 Simpan
                </button>
              </div>

              {configTab === 'strategy' ? (
                <div className="space-y-4 font-mono">
                  {/* 4 Direct Parameters in 2x2 Grid */}
                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div className="space-y-1 p-2.5 rounded-lg bg-obsidian-950 border border-obsidian-800">
                      <label className="text-slate-300 text-[10px] uppercase font-bold flex items-center justify-between">
                        <span>1. Dolar / Trade</span>
                        <span className="text-emerald-400">≈ {formatIdr(snipeAmountIdr)}</span>
                      </label>
                      <div className="relative">
                        <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 font-bold">$</span>
                        <input
                          type="number"
                          step="any"
                          min="0.1"
                          value={snipeUsdInput}
                          onChange={(e) => {
                            const raw = e.target.value;
                            setSnipeUsdInput(raw);
                            const usd = parseFloat(raw);
                            setSnipeAmountIdr(!isNaN(usd) && usd >= 0 ? Math.round(usd * usdIdr) : 0);
                          }}
                          onBlur={() => {
                            const usd = parseFloat(snipeUsdInput);
                            if (!isNaN(usd) && usd > 0) {
                              syncQuickParamsSilently(usd, undefined, undefined);
                            }
                          }}
                          className="w-full pl-6 pr-2 py-1.5 rounded bg-obsidian-900 border border-obsidian-700 text-emerald-300 font-extrabold text-xs"
                          placeholder="1.00"
                        />
                      </div>
                    </div>

                    <div className="space-y-1 p-2.5 rounded-lg bg-obsidian-950 border border-obsidian-800">
                      <label className="text-slate-300 text-[10px] uppercase font-bold flex items-center justify-between">
                        <span>2. Maks Posisi</span>
                        <span className="text-cyan-400">{Number(maxOpenPositions) || 0} Koin</span>
                      </label>
                      <div className="relative">
                        <input
                          type="number"
                          step="1"
                          min="1"
                          max="20"
                          value={maxOpenPositions}
                          onChange={(e) => {
                            const val = e.target.value;
                            setMaxOpenPositions(val === '' ? '' : parseInt(val, 10));
                          }}
                          onBlur={() => {
                            const pos = parseInt(String(maxOpenPositions), 10);
                            if (!isNaN(pos) && pos >= 1) {
                              syncQuickParamsSilently(undefined, pos, undefined);
                            }
                          }}
                          placeholder="5"
                          className="w-full px-2.5 pr-9 py-1.5 rounded bg-obsidian-900 border border-obsidian-700 text-cyan-300 font-extrabold text-xs"
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-slate-500 pointer-events-none">Slot</span>
                      </div>
                    </div>

                    <div className="space-y-1 p-2.5 rounded-lg bg-obsidian-950 border border-obsidian-800">
                      <label className="text-slate-300 text-[10px] uppercase font-bold flex items-center justify-between">
                        <span>3. Slippage</span>
                        <span className="text-amber-400">{slippage === '' ? 0 : slippage}%</span>
                      </label>
                      <div className="relative">
                        <input
                          type="number"
                          step="any"
                          min="0.1"
                          max="25"
                          value={slippage}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSlippage(val === '' ? '' : val);
                          }}
                          onBlur={() => {
                            const slp = parseFloat(String(slippage));
                            if (!isNaN(slp) && slp > 0) {
                              syncQuickParamsSilently(undefined, undefined, slp);
                            }
                          }}
                          placeholder="1.5"
                          className="w-full px-2.5 pr-6 py-1.5 rounded bg-obsidian-900 border border-obsidian-700 text-amber-300 font-extrabold text-xs"
                        />
                        <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 font-bold pointer-events-none">%</span>
                      </div>
                    </div>

                    <div className="space-y-1 p-2.5 rounded-lg bg-obsidian-950 border border-emerald-500/30">
                      <label className="text-slate-300 text-[10px] uppercase font-bold flex items-center justify-between">
                        <span>{!isLive ? '4. Modal Paper' : '4. Kas DEX'}</span>
                        <span className="text-emerald-400">
                          {!isLive ? formatUsd(paperInitialUsd) : `${liveUsdcBal.toFixed(2)} USDC`}
                        </span>
                      </label>
                      {!isLive ? (
                        <button
                          type="button"
                          onClick={() => setShowResetPaperModal(true)}
                          className="w-full px-2.5 py-1.5 rounded bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/40 font-extrabold text-xs transition flex items-center justify-between"
                        >
                          <span>⚙️ Atur</span>
                          <span className="text-white underline">{formatIdr(paperInitialIdr)}</span>
                        </button>
                      ) : (
                        <div className="px-2.5 py-1.5 rounded bg-obsidian-900 border border-obsidian-700 text-cyan-300 font-bold text-xs flex items-center justify-between">
                          <span>{Number(liveGasBal).toFixed(4)} SOL</span>
                          <span className="text-[10px] text-amber-300">Gas</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Strategy Mode Selector (Stacked cleanly) */}
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-extrabold uppercase tracking-wider text-slate-300 flex items-center gap-1.5">
                        <LucideIcon name="zap" className="w-3.5 h-3.5 text-amber-400" />
                        Mode Strategi Bot
                      </span>
                      {isRunning && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-500/20 text-amber-300 border border-amber-500/40">
                          🔒 Terkunci saat Aktif
                        </span>
                      )}
                    </div>

                    <div className="space-y-2">
                      {BOT_STRATEGY_MODES.map((m) => {
                        const isSelected = strategyMode === m.id;
                        const isLockedOther = isRunning && !isSelected;
                        const srvStat =
                          configQuery.data?.strategy_stats?.[m.id] ||
                          botQuery.data?.strategy_stats?.[m.id] ||
                          botQuery.data?.sniper_config?.strategy_stats?.[m.id];
                        const paperTrades = Number(srvStat?.paper_trades_count ?? 0);
                        const paperWins = Number(srvStat?.paper_wins ?? 0);
                        const paperWr = Number(srvStat?.paper_winrate_pct ?? 0);
                        const liveTrades = Number(srvStat?.live_trades_count ?? 0);
                        const liveWins = Number(srvStat?.live_wins ?? 0);
                        const liveWr = Number(srvStat?.live_winrate_pct ?? 0);
                        const activeModeTrades = isLive ? liveTrades : paperTrades;
                        const activeModeWr = isLive ? liveWr : paperWr;
                        const displayWinrate =
                          activeModeTrades > 0 ? `${activeModeWr.toFixed(1)}%` : '— (Belum ada trade)';

                        return (
                          <button
                            key={m.id}
                            type="button"
                            disabled={isLockedOther}
                            onClick={() => handleSelectStrategyMode(m.id as 'SAFE' | 'DEFAULT' | 'AGGRESSIVE')}
                            className={`w-full text-left p-3 rounded-xl border transition space-y-2 ${
                              isSelected
                                ? m.activeClass
                                : isLockedOther
                                ? 'bg-obsidian-950/50 border-obsidian-800/50 text-slate-500 opacity-50 cursor-not-allowed'
                                : 'bg-obsidian-950 border-obsidian-800 hover:border-obsidian-700 text-slate-300'
                            }`}
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className={`px-2 py-0.5 rounded text-[10px] font-extrabold border shrink-0 ${m.badgeClass}`}>
                                  {m.badge}
                                </span>
                                <span className="text-xs font-extrabold text-white truncate">{m.title}</span>
                              </div>
                              <span className={`px-2 py-0.5 rounded text-[10px] font-extrabold border shrink-0 ${m.winrateBadgeClass}`}>
                                🎯 {displayWinrate}
                              </span>
                            </div>

                            <p className="text-[11px] text-slate-300 leading-snug font-sans">{m.desc}</p>

                            <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5 border-t border-obsidian-800/80 text-[10px]">
                              <span className="text-emerald-300">
                                🟢 Paper: {paperTrades > 0 ? `${paperWr.toFixed(1)}% (${paperWins}W/${Math.max(0, paperTrades - paperWins)}L)` : '—'}
                              </span>
                              <span className="text-rose-300">
                                🔴 Live: {liveTrades > 0 ? `${liveWr.toFixed(1)}% (${liveWins}W/${Math.max(0, liveTrades - liveWins)}L)` : '—'}
                              </span>
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="space-y-3 font-mono text-xs">
                  {/* Relay Selector */}
                  <div className="p-3 rounded-lg bg-obsidian-950 border border-obsidian-800 space-y-1.5">
                    <label className="text-slate-400 block uppercase text-[10px]">
                      0-Slot / Anti-MEV Relay Node
                    </label>
                    <select
                      value={relayMode}
                      onChange={(e) => setRelayMode(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded bg-obsidian-900 border border-obsidian-700 text-cyan-300 font-bold"
                    >
                      {RELAY_OPTIONS.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.label}
                        </option>
                      ))}
                    </select>
                    <span className="text-[10px] text-slate-500 block">
                      {RELAY_OPTIONS.find((r) => r.id === relayMode)?.desc}
                    </span>
                  </div>

                  {/* Filter Koin Baru & Jito/Slippage */}
                  <div className="grid grid-cols-2 gap-2.5">
                    <div className="p-2.5 rounded-lg bg-obsidian-950 border border-amber-500/30 space-y-1.5">
                      <label className="text-amber-300 block uppercase text-[10px] font-bold">
                        Filter Koin Baru
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <input
                            type="number"
                            step="15"
                            value={maxTokenAgeMinutes}
                            onChange={(e) => setMaxTokenAgeMinutes(e.target.value === '' ? '' : Number(e.target.value))}
                            className="w-full px-2 py-1 rounded bg-obsidian-900 border border-obsidian-700 text-amber-300 font-bold"
                          />
                          <span className="text-[9px] text-slate-400">Max Umur (m)</span>
                        </div>
                        <div>
                          <input
                            type="number"
                            step="50000"
                            value={maxMarketCapUsd}
                            onChange={(e) => setMaxMarketCapUsd(e.target.value === '' ? '' : Number(e.target.value))}
                            className="w-full px-2 py-1 rounded bg-obsidian-900 border border-obsidian-700 text-cyan-300 font-bold"
                          />
                          <span className="text-[9px] text-slate-400">Max MCap ($)</span>
                        </div>
                      </div>
                    </div>

                    <div className="p-2.5 rounded-lg bg-obsidian-950 border border-obsidian-800 space-y-1.5">
                      <label className="text-slate-400 block uppercase text-[10px]">
                        Jito Bribe &amp; Slippage
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <input
                            type="number"
                            step="0.001"
                            value={jitoTip}
                            onChange={(e) => setJitoTip(e.target.value === '' ? '' : e.target.value)}
                            className="w-full px-2 py-1 rounded bg-obsidian-900 border border-obsidian-700 text-cyan-400 font-bold"
                          />
                          <span className="text-[9px] text-slate-500">Bribe (SOL)</span>
                        </div>
                        <div>
                          <input
                            type="number"
                            step="0.5"
                            value={slippage}
                            onChange={(e) => setSlippage(e.target.value === '' ? '' : e.target.value)}
                            className="w-full px-2 py-1 rounded bg-obsidian-900 border border-obsidian-700 text-emerald-400 font-bold"
                          />
                          <span className="text-[9px] text-slate-500">Slippage (%)</span>
                        </div>
                      </div>
                    </div>

                    <div className="p-2.5 rounded-lg bg-obsidian-950 border border-obsidian-800 space-y-1.5">
                      <label className="text-slate-400 block uppercase text-[10px]">
                        Curve &amp; Max Dev
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <input
                            type="number"
                            step="5"
                            value={minBondingPct}
                            onChange={(e) => setMinBondingPct(e.target.value === '' ? '' : Number(e.target.value))}
                            className="w-full px-2 py-1 rounded bg-obsidian-900 border border-obsidian-700 text-amber-300 font-bold"
                          />
                          <span className="text-[9px] text-slate-500">Min Curve (%)</span>
                        </div>
                        <div>
                          <input
                            type="number"
                            step="1"
                            value={maxDevHoldPct}
                            onChange={(e) => setMaxDevHoldPct(e.target.value === '' ? '' : Number(e.target.value))}
                            className="w-full px-2 py-1 rounded bg-obsidian-900 border border-obsidian-700 text-emerald-300 font-bold"
                          />
                          <span className="text-[9px] text-slate-500">Max Dev (%)</span>
                        </div>
                      </div>
                    </div>

                    <div className="p-2.5 rounded-lg bg-obsidian-950 border border-obsidian-800 space-y-1.5">
                      <label className="text-slate-400 block uppercase text-[10px]">
                        Auto TP &amp; SL
                      </label>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <input
                            type="number"
                            step="5"
                            value={autoTpPct}
                            onChange={(e) => setAutoTpPct(e.target.value === '' ? '' : Number(e.target.value))}
                            className="w-full px-2 py-1 rounded bg-obsidian-900 border border-obsidian-700 text-emerald-400 font-bold"
                          />
                          <span className="text-[9px] text-emerald-400/80">TP +%</span>
                        </div>
                        <div>
                          <input
                            type="number"
                            step="1"
                            value={autoSlPct}
                            onChange={(e) => setAutoSlPct(e.target.value === '' ? '' : Number(e.target.value))}
                            className="w-full px-2 py-1 rounded bg-obsidian-900 border border-obsidian-700 text-rose-400 font-bold"
                          />
                          <span className="text-[9px] text-rose-400/80">SL -%</span>
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Checkboxes */}
                  <div className="p-3 rounded-lg bg-obsidian-950 border border-obsidian-800 space-y-2">
                    <label className="flex items-center gap-2 cursor-pointer text-amber-300">
                      <input
                        type="checkbox"
                        checked={onlyNewCreations}
                        onChange={(e) => setOnlyNewCreations(e.target.checked)}
                        className="rounded border-obsidian-700 bg-obsidian-950 text-amber-500"
                      />
                      <span>🔥 Wajib Koin Baru (Blokir BONK/PEPE/WIF)</span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer text-slate-300">
                      <input
                        type="checkbox"
                        checked={trailingStop}
                        onChange={(e) => setTrailingStop(e.target.checked)}
                        className="rounded border-obsidian-700 bg-obsidian-950 text-emerald-500"
                      />
                      <span>📈 Trailing Stop-Loss ({trailingPct}%)</span>
                    </label>

                    <label className="flex items-center gap-2 cursor-pointer text-slate-300">
                      <input
                        type="checkbox"
                        checked={multiWalletRot}
                        onChange={(e) => setMultiWalletRot(e.target.checked)}
                        className="rounded border-obsidian-700 bg-obsidian-950 text-cyan-500"
                      />
                      <span>🔄 Multi-Wallet Anti-Bubble Rotation</span>
                    </label>
                  </div>
                </div>
              )}
            </div>
          );

          const botLogsBlock = <BotActivityCard botStatus={botQuery.data?.status} />;

          const kpiCardsBlock = (
            <section
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3"
              data-purpose="auto-sniper-kpi-grid"
            >
              {/* CARD 1: TOTAL EKUITAS */}
              <div className="bg-obsidian-900 border border-obsidian-700/80 rounded-xl p-3.5 transition hover:border-obsidian-600 shadow-md">
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="text-slate-400 font-medium">Total Ekuitas</span>
                  <span
                    className={`text-[10px] font-mono px-2 py-0.5 rounded font-bold border ${
                      isLive
                        ? 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                        : 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                    }`}
                  >
                    {isLive ? 'LIVE ON-CHAIN' : 'PAPER SIMULASI'}
                  </span>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-extrabold font-mono tracking-tight text-white">
                    {formatUsd(activeEquityUsd)}
                  </span>
                  <span className="text-xs text-slate-400 font-mono">≈ {formatIdr(activeEquityIdr)}</span>
                </div>
                <div className="mt-2.5 text-[11px] text-slate-400 flex items-center justify-between border-t border-obsidian-800/80 pt-2">
                  <span>{isLive ? `${liveWallets.length} Dompet On-Chain` : `Modal Awal ${formatIdr(paperInitialIdr)}`}</span>
                  {isLive ? (
                    <span className="font-mono text-cyan-400 text-[10px]">Solana Mainnet</span>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setShowResetPaperModal(true)}
                      className="px-2.5 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 border border-emerald-500/40 font-mono text-[10px] font-bold transition"
                    >
                      ⚙️ Atur Modal Paper
                    </button>
                  )}
                </div>
              </div>

              {/* CARD 2: SALDO KAS TERSEDIA */}
              <div className="bg-obsidian-900 border border-obsidian-700/80 rounded-xl p-3.5 transition hover:border-obsidian-600 shadow-md">
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="text-slate-400 font-medium">Saldo Kas Tersedia</span>
                  <span
                    className={`text-[10px] font-mono px-1.5 py-0.5 rounded font-bold border ${
                      isLive
                        ? 'bg-cyan-500/15 text-cyan-400 border-cyan-500/30'
                        : 'bg-emerald-500/15 text-emerald-400 border-emerald-500/30'
                    }`}
                  >
                    {isLive ? 'TOTAL WALLET TRADING' : 'SIAP SNIPE'}
                  </span>
                </div>
                {isLive ? (
                  <div className="space-y-2 mt-1">
                    <div>
                      <div className="flex items-baseline gap-2">
                        <span className="text-xl font-extrabold font-mono text-emerald-400">
                          {formatUsd(liveCashUsd)}
                        </span>
                        <span className="text-xs text-slate-300 font-mono font-medium">
                          ≈ {formatIdr(liveCashIdr)}
                        </span>
                      </div>
                    </div>
                    <div className="border-t border-obsidian-800/80 pt-1.5 grid grid-cols-2 gap-2 text-[10px] font-mono">
                      <div className="bg-obsidian-950/60 p-1.5 rounded border border-obsidian-800/50">
                        <div className="text-slate-400">Kas USDC</div>
                        <div className="font-bold text-cyan-300 truncate">
                          {liveUsdcBal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USDC
                        </div>
                      </div>
                      <div className="bg-obsidian-950/60 p-1.5 rounded border border-obsidian-800/50">
                        <div className="text-slate-400">Gas ({liveGasToken})</div>
                        <div className="font-bold text-amber-300 truncate">
                          {Number(liveGasBal).toFixed(4)} SOL
                        </div>
                      </div>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="flex items-baseline gap-2">
                      <span className="text-2xl font-extrabold font-mono tracking-tight text-white">
                        {formatUsd(activeCashUsd)}
                      </span>
                      <span className="text-xs text-emerald-400 font-mono">≈ {formatIdr(activeCashIdr)}</span>
                    </div>
                    <div className="mt-2.5 text-[11px] text-slate-400 flex items-center justify-between border-t border-obsidian-800/80 pt-2">
                      <span>Kas Virtual Bot</span>
                      <span className="font-mono text-slate-300 text-[10px]">IDR Liquid</span>
                    </div>
                  </>
                )}
              </div>

              {/* CARD 3: POSISI TERBUKA */}
              <div className="bg-obsidian-900 border border-obsidian-700/80 rounded-xl p-3.5 transition hover:border-obsidian-600 shadow-md">
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="text-slate-400 font-medium">Posisi Terbuka</span>
                  <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-obsidian-850 text-cyan-300 border border-obsidian-700 font-bold">
                    {holdingsCount}/{displayMaxSlots} SLOT
                  </span>
                </div>
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-extrabold font-mono tracking-tight text-cyan-400">
                    {holdingsCount} <span className="text-xs font-normal text-slate-400">Koin</span>
                  </span>
                  <span className="text-xs text-slate-400 font-mono">
                    Valuasi: {formatIdr(holdingsValIdr)}
                  </span>
                </div>
                <div className="mt-2.5 text-[11px] text-slate-400 flex items-center justify-between border-t border-obsidian-800/80 pt-2">
                  <span>Auto TP +{autoTpPct}% • SL -{autoSlPct}%</span>
                  <span className="font-mono text-slate-300 text-[10px]">
                    {holdingsValUsd > 0 ? formatUsd(holdingsValUsd) : '$0.00'}
                  </span>
                </div>
              </div>

              {/* CARD 4: PNL PORTFOLIO */}
              <div className="bg-obsidian-900 border border-obsidian-700/80 rounded-xl p-3.5 transition hover:border-obsidian-600 shadow-md">
                <div className="flex items-center justify-between text-xs mb-1.5">
                  <span className="text-slate-400 font-medium">PnL Posisi</span>
                  <span
                    className={`text-[10px] font-mono px-1.5 py-0.5 rounded font-bold border ${
                      pnlIsPositive
                        ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40'
                        : 'bg-rose-500/20 text-rose-300 border-rose-500/40'
                    }`}
                  >
                    {pnlIsPositive ? 'PROFIT' : 'LOSS'}
                  </span>
                </div>
                <div className="flex items-baseline gap-2">
                  <span
                    className={`text-2xl font-extrabold font-mono tracking-tight ${
                      pnlIsPositive ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    {pnlIsPositive ? '+' : ''}
                    {formatIdr(unrealizedPnlIdr)}
                  </span>
                  <span
                    className={`text-xs font-mono font-bold ${
                      pnlIsPositive ? 'text-emerald-400' : 'text-rose-400'
                    }`}
                  >
                    ({pnlIsPositive ? '+' : ''}{unrealizedPnlPct.toFixed(2)}%)
                  </span>
                </div>

                {(() => {
                  const d = portfolioQuery.data;
                  const paperWr = Number(d?.paper_winrate_pct ?? (selectedMode === 'PAPER' ? d?.alltime_winrate_pct : 0) ?? 0);
                  const paperWins = Number(d?.paper_wins ?? (selectedMode === 'PAPER' ? d?.alltime_wins : 0) ?? 0);
                  const paperLosses = Number(d?.paper_losses ?? (selectedMode === 'PAPER' ? d?.alltime_losses : 0) ?? 0);
                  const paperTotal = Number(d?.paper_trades ?? (selectedMode === 'PAPER' ? d?.alltime_trades : 0) ?? 0);

                  const liveWr = Number(d?.live_winrate_pct ?? (selectedMode === 'LIVE' ? d?.alltime_winrate_pct : 0) ?? 0);
                  const liveWins = Number(d?.live_wins ?? (selectedMode === 'LIVE' ? d?.alltime_wins : 0) ?? 0);
                  const liveLosses = Number(d?.live_losses ?? (selectedMode === 'LIVE' ? d?.alltime_losses : 0) ?? 0);
                  const liveTotal = Number(d?.live_trades ?? (selectedMode === 'LIVE' ? d?.alltime_trades : 0) ?? 0);

                  return (
                    <div className="mt-2 pt-2 border-t border-obsidian-800/80 grid grid-cols-2 gap-2 font-mono text-[10px]">
                      <div className={`px-2 py-1 rounded border ${selectedMode === 'PAPER' ? 'bg-emerald-500/10 border-emerald-500/40' : 'bg-obsidian-950/70 border-obsidian-800/70'}`}>
                        <div className="flex items-center justify-between">
                          <span className="text-emerald-300 font-bold">🟢 PAPER</span>
                          <span className="text-white font-extrabold">{paperTotal > 0 ? `${paperWr.toFixed(1)}%` : '—'}</span>
                        </div>
                        <div className="text-[9px] text-slate-400">{paperWins}W/{paperLosses}L ({paperTotal})</div>
                      </div>
                      <div className={`px-2 py-1 rounded border ${selectedMode === 'LIVE' ? 'bg-rose-500/10 border-rose-500/40' : 'bg-obsidian-950/70 border-obsidian-800/70'}`}>
                        <div className="flex items-center justify-between">
                          <span className="text-rose-300 font-bold">🔴 LIVE</span>
                          <span className="text-white font-extrabold">{liveTotal > 0 ? `${liveWr.toFixed(1)}%` : '—'}</span>
                        </div>
                        <div className="text-[9px] text-slate-400">{liveWins}W/{liveLosses}L ({liveTotal})</div>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </section>
          );

          return (
            <div className="space-y-4">
              {kpiCardsBlock}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
                {/* Kolom Kiri (7 Col): Quick Snipe, Posisi Aktif, & Radar Koin Baru */}
                <div className="lg:col-span-7 space-y-4">
                  {snipeBarBlock}
                  {positionsBlock}
                  {radarBlock}
                </div>

                {/* Kolom Kanan (5 Col): Tabbed Strategi/Config & Live Bot Activity */}
                <div className="lg:col-span-5 space-y-4">
                  {configPanelBlock}
                  {botLogsBlock}
                </div>
              </div>
            </div>
          );
        })()}
      </QueryState>

      <StartBotModal
        isOpen={showStartBotModal}
        onClose={() => setShowStartBotModal(false)}
        onConfirm={handleConfirmStartBot}
        mode={selectedMode}
        strategyMode={strategyMode}
        initialBuyAmountUsd={Number(((configQuery.data?.buy_amount_usd) || Number(snipeUsdInput) || (snipeAmountIdr / usdIdr)).toFixed(2)) || 1.0}
        initialMaxPositions={Number(maxOpenPositions) || 5}
        initialSlippagePct={Number(slippage) || 1.5}
        usdIdr={usdIdr}
        solPrice={liveGasBal > 0.0001 ? Math.round(liveGasUsd / liveGasBal) : 145}
        liveUsdcBal={liveUsdcBal}
        liveGasBal={liveGasBal}
        liveGasToken={liveGasToken}
      />

      <ResetPaperModal
        isOpen={showResetPaperModal}
        onClose={() => setShowResetPaperModal(false)}
        onConfirm={handleConfirmResetPaper}
        currentInitialUsd={paperInitialUsd}
        usdIdr={usdIdr}
      />
    </div>
  );
}
