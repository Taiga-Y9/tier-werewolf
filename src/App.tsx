import { useEffect, useState, useRef } from 'react';
import {
  Crown,
  Clock,
  Plus,
  Play,
  RotateCcw,
  Users,
  Dices,
  AlertTriangle,
  Vote,
  CheckCircle2,
  XCircle,
  Trophy,
  Send,
  LogIn,
  Copy,
  Check,
} from 'lucide-react';
import { GENRE_PRESETS } from './data/presets';
import { supabase } from './supabaseClient';

type Rank = 'S' | 'A' | 'B' | 'C' | 'D';
type Mode = 'werewolf' | 'classic';
type Phase =
  | 'lobby'
  | 'playing'
  | 'discussion'
  | 'voting'
  | 'last_chance'
  | 'result'
  | 'classic_create'
  | 'classic_vote'
  | 'classic_result';

interface Player {
  id: string;
  name: string;
  color: string;
}

interface TierItem {
  id: string;
  text: string;
  rank: Rank;
  ownerId: string;
}

interface ClassicSubmission {
  ownerId: string;
  items: TierItem[];
}

interface RoomState {
  phase: Phase;
  mode: Mode;
  rounds: number;
  selectedGenreId: string;
  topicMode: 'random' | 'custom';
  customTopic: string;
  discussionSeconds: number;
  classicTimeLimitMin: number;
  activeGenreName: string;
  activeTopic: string;
  baseBlocks: string[];
  players: Player[];
  hostId: string;
  // 人狼モード
  werewolfId: string;
  blocks: string[];
  tierItems: TierItem[];
  turnOrder: string[];
  currentTurnIndex: number;
  votes: Record<string, string>;
  accusedId: string;
  winner: 'citizen' | 'werewolf' | null;
  winReason: string;
  discussionEndAt: number | null;
  // 通常モード
  classicSubmissions: ClassicSubmission[];
  classicRevealIndex: number;
  classicVotes: Record<number, Record<string, string>>;
  classicScores: Record<string, number>;
  classicEndAt: number | null;
}

const RANK_CONFIG: { rank: Rank; label: string; bg: string }[] = [
  { rank: 'S', label: 'S', bg: 'bg-[#FF6B6B]' },
  { rank: 'A', label: 'A', bg: 'bg-[#FFA94D]' },
  { rank: 'B', label: 'B', bg: 'bg-[#FFE066]' },
  { rank: 'C', label: 'C', bg: 'bg-[#69DB7C]' },
  { rank: 'D', label: 'D', bg: 'bg-[#74C0FC]' },
];

const PLAYER_COLORS = ['#FF6B6B', '#4ECDC4', '#FFE066', '#B197FC', '#69DB7C', '#FFA94D', '#74C0FC', '#F783AC'];

function createRoomId() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let id = '';
  for (let i = 0; i < 4; i++) id += chars[Math.floor(Math.random() * chars.length)];
  return id;
}

function getOrCreatePlayerId() {
  const saved = sessionStorage.getItem('tier_party_player_id');
  if (saved) return saved;
  const id = `p-${Math.random().toString(36).slice(2, 10)}`;
  sessionStorage.setItem('tier_party_player_id', id);
  return id;
}

export default function App() {
  const [myId] = useState<string>(() => getOrCreatePlayerId());
  const [myName, setMyName] = useState<string>(() => sessionStorage.getItem('tier_party_name') || '');
  const [roomInput, setRoomInput] = useState('');
  const [roomId, setRoomId] = useState<string | null>(null);
  const [state, setState] = useState<RoomState | null>(null);
  const [errorMsg, setErrorMsg] = useState('');
  const [copied, setCopied] = useState(false);

  // 各プレイヤー個別のUI状態
  const [draggedBlock, setDraggedBlock] = useState<string | null>(null);
  const [dragOverRank, setDragOverRank] = useState<Rank | null>(null);
  const [selectedRank, setSelectedRank] = useState<Rank>('S');
  const [customText, setCustomText] = useState('');
  const [nowTick, setNowTick] = useState<number>(Date.now());

  // 通常モード用：自分のローカル作成ドラフト
  const [myClassicDraft, setMyClassicDraft] = useState<TierItem[]>([]);
  const [myClassicBlocks, setMyClassicBlocks] = useState<string[]>([]);
  const lastClassicPhaseRef = useRef<string>('');

  // タイマー表示を1秒ごとに更新
  useEffect(() => {
    const timer = setInterval(() => setNowTick(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);

  // 通常モードの作成フェーズ開始時に、自分の手元ブロックを初期化
  useEffect(() => {
    if (!state) return;
    if (state.phase === 'classic_create' && lastClassicPhaseRef.current !== 'classic_create') {
      setMyClassicDraft([]);
      setMyClassicBlocks(state.baseBlocks.slice(0, 10));
      setCustomText('');
    }
    lastClassicPhaseRef.current = state.phase;
  }, [state?.phase, state?.baseBlocks]);

  // Supabase Realtime 購読
  useEffect(() => {
    if (!roomId) return;

    const channel = supabase
      .channel(`room-${roomId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'rooms', filter: `id=eq.${roomId}` },
        (payload) => {
          const row = payload.new as { state?: RoomState } | undefined;
          if (row?.state) setState(row.state);
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [roomId]);

  const syncState = async (targetRoomId: string, nextState: RoomState) => {
    setState(nextState);
    const { error } = await supabase
      .from('rooms')
      .upsert({ id: targetRoomId, state: nextState, updated_at: new Date().toISOString() });
    if (error) {
      console.error(error);
      setErrorMsg('通信エラーが発生しました。もう一度お試しください。');
    }
  };

  const updateState = async (updater: (prev: RoomState) => RoomState) => {
    if (!roomId || !state) return;
    const next = updater(state);
    await syncState(roomId, next);
  };

  // ルーム作成
  const createRoom = async () => {
    if (!myName.trim()) {
      setErrorMsg('ニックネームを入力してください');
      return;
    }
    setErrorMsg('');
    sessionStorage.setItem('tier_party_name', myName.trim());

    const newRoomId = createRoomId();
    const initialState: RoomState = {
      phase: 'lobby',
      mode: 'werewolf',
      rounds: 2,
      selectedGenreId: GENRE_PRESETS[0].id,
      topicMode: 'random',
      customTopic: '',
      discussionSeconds: 120,
      classicTimeLimitMin: 3,
      activeGenreName: '',
      activeTopic: '',
      baseBlocks: [],
      players: [{ id: myId, name: myName.trim(), color: PLAYER_COLORS[0] }],
      hostId: myId,
      werewolfId: '',
      blocks: [],
      tierItems: [],
      turnOrder: [],
      currentTurnIndex: 0,
      votes: {},
      accusedId: '',
      winner: null,
      winReason: '',
      discussionEndAt: null,
      classicSubmissions: [],
      classicRevealIndex: 0,
      classicVotes: {},
      classicScores: {},
      classicEndAt: null,
    };

    const { error } = await supabase
      .from('rooms')
      .insert({ id: newRoomId, state: initialState });
    if (error) {
      console.error(error);
      setErrorMsg('ルーム作成に失敗しました。Supabaseの設定を確認してください。');
      return;
    }
    setRoomId(newRoomId);
    setState(initialState);
  };

  // ルーム参加
  const joinRoom = async () => {
    if (!myName.trim()) {
      setErrorMsg('ニックネームを入力してください');
      return;
    }
    const targetId = roomInput.trim().toUpperCase();
    if (!targetId) {
      setErrorMsg('ルームIDを入力してください');
      return;
    }
    setErrorMsg('');
    sessionStorage.setItem('tier_party_name', myName.trim());

    const { data, error } = await supabase
      .from('rooms')
      .select('state')
      .eq('id', targetId)
      .single();

    if (error || !data) {
      setErrorMsg('そのルームIDは見つかりませんでした');
      return;
    }

    const current = data.state as RoomState;
    const alreadyIn = current.players.some((p) => p.id === myId);
    const nextPlayers = alreadyIn
      ? current.players
      : [
          ...current.players,
          {
            id: myId,
            name: myName.trim(),
            color: PLAYER_COLORS[current.players.length % PLAYER_COLORS.length],
          },
        ];

    const nextState: RoomState = { ...current, players: nextPlayers };
    await syncState(targetId, nextState);
    setRoomId(targetId);
  };

  const copyRoomId = () => {
    if (!roomId) return;
    navigator.clipboard.writeText(roomId);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const startGame = async () => {
    if (!state) return;
    if (state.players.length < 2) {
      alert('2人以上参加してからスタートしてください！');
      return;
    }

    const preset = GENRE_PRESETS.find((g) => g.id === state.selectedGenreId) ?? GENRE_PRESETS[0];
    const chosenTopic =
      state.topicMode === 'custom' && state.customTopic.trim()
        ? state.customTopic.trim()
        : preset.topics[Math.floor(Math.random() * preset.topics.length)];
    const shuffledBlocks = [...new Set(preset.blocks)].sort(() => Math.random() - 0.5);

    if (state.mode === 'werewolf') {
      const randomWolf = state.players[Math.floor(Math.random() * state.players.length)].id;
      const order: string[] = [];
      for (let r = 0; r < state.rounds; r++) {
        const shuffled = [...state.players].sort(() => Math.random() - 0.5).map((p) => p.id);
        order.push(...shuffled);
      }

      await updateState((prev) => ({
        ...prev,
        phase: 'playing',
        activeGenreName: preset.name,
        activeTopic: chosenTopic,
        baseBlocks: shuffledBlocks,
        werewolfId: randomWolf,
        blocks: shuffledBlocks,
        tierItems: [],
        turnOrder: order,
        currentTurnIndex: 0,
        votes: {},
        accusedId: '',
        winner: null,
        winReason: '',
        discussionEndAt: null,
      }));
    } else {
      const endAt =
        state.classicTimeLimitMin > 0 ? Date.now() + state.classicTimeLimitMin * 60 * 1000 : null;
      await updateState((prev) => ({
        ...prev,
        phase: 'classic_create',
        activeGenreName: preset.name,
        activeTopic: chosenTopic,
        baseBlocks: shuffledBlocks,
        classicSubmissions: [],
        classicRevealIndex: 0,
        classicVotes: {},
        classicScores: {},
        classicEndAt: endAt,
      }));
    }
  };

  // --- 人狼モード：アイテム配置 ---
  const placeItemWerewolf = async (text: string, rank: Rank, fromBlock: boolean) => {
    if (!state || !text.trim()) return;
    const currentPlayerId = state.turnOrder[state.currentTurnIndex];
    if (currentPlayerId !== myId) return;
    if (state.tierItems.some((item) => item.text === text.trim())) {
      alert('すでにティア表にあるアイテムです！');
      return;
    }

    const newItem: TierItem = {
      id: `${Date.now()}-${Math.random()}`,
      text: text.trim(),
      rank,
      ownerId: myId,
    };

    const nextIndex = state.currentTurnIndex + 1;
    const finished = nextIndex >= state.turnOrder.length;

    if (!fromBlock) setCustomText('');

    await updateState((prev) => ({
      ...prev,
      tierItems: [...prev.tierItems, newItem],
      blocks: fromBlock ? prev.blocks.filter((b) => b !== text) : prev.blocks,
      currentTurnIndex: nextIndex,
      phase: finished ? 'discussion' : 'playing',
      discussionEndAt: finished ? Date.now() + prev.discussionSeconds * 1000 : prev.discussionEndAt,
    }));
  };

  const handleVoteWerewolf = async (targetId: string) => {
    if (!state) return;
    if (state.votes[myId]) return;

    const nextVotes = { ...state.votes, [myId]: targetId };
    const allVoted = Object.keys(nextVotes).length >= state.players.length;

    if (!allVoted) {
      await updateState((prev) => ({ ...prev, votes: nextVotes }));
      return;
    }

    const counts: Record<string, number> = {};
    Object.values(nextVotes).forEach((id) => {
      counts[id] = (counts[id] || 0) + 1;
    });
    const sorted = Object.entries(counts).sort((a, b) => b[1] - a[1]);
    const topPlayerId = sorted[0][0];

    if (topPlayerId === state.werewolfId) {
      await updateState((prev) => ({
        ...prev,
        votes: nextVotes,
        accusedId: topPlayerId,
        phase: 'last_chance',
      }));
    } else {
      await updateState((prev) => ({
        ...prev,
        votes: nextVotes,
        accusedId: topPlayerId,
        winner: 'werewolf',
        winReason: '市民は人狼を見つけられませんでした！',
        phase: 'result',
      }));
    }
  };

  const handleLastChanceJudge = async (correct: boolean) => {
    await updateState((prev) => ({
      ...prev,
      winner: correct ? 'werewolf' : 'citizen',
      winReason: correct
        ? 'バレたものの、お題を見事に当てて逆転勝利！'
        : '人狼を当て、お題当てからも守り抜きました！',
      phase: 'result',
    }));
  };

  // --- 通常モード（自分のドラフト操作） ---
  const placeItemClassic = (text: string, rank: Rank, fromBlock: boolean) => {
    if (!text.trim()) return;
    if (myClassicDraft.some((item) => item.text === text.trim())) {
      alert('すでにこのティア表にあるアイテムです！');
      return;
    }
    const newItem: TierItem = {
      id: `${Date.now()}-${Math.random()}`,
      text: text.trim(),
      rank,
      ownerId: myId,
    };
    setMyClassicDraft((prev) => [...prev, newItem]);
    if (fromBlock) {
      setMyClassicBlocks((prev) => prev.filter((b) => b !== text));
    } else {
      setCustomText('');
    }
  };

  const removeItemClassic = (itemId: string) => {
    const target = myClassicDraft.find((item) => item.id === itemId);
    if (!target) return;
    setMyClassicDraft((prev) => prev.filter((item) => item.id !== itemId));
    setMyClassicBlocks((prev) => (prev.includes(target.text) ? prev : [...prev, target.text]));
  };

  const submitMyClassicBoard = async () => {
    if (!state) return;
    if (myClassicDraft.length === 0) {
      alert('最低1つはアイテムを置いてください！');
      return;
    }

    const others = state.classicSubmissions.filter((s) => s.ownerId !== myId);
    const nextSubs = [...others, { ownerId: myId, items: myClassicDraft }];
    const allSubmitted = nextSubs.length >= state.players.length;

    if (!allSubmitted) {
      await updateState((prev) => ({ ...prev, classicSubmissions: nextSubs }));
      return;
    }

    const shuffled = [...nextSubs].sort(() => Math.random() - 0.5);
    await updateState((prev) => ({
      ...prev,
      classicSubmissions: shuffled,
      classicRevealIndex: 0,
      classicVotes: {},
      phase: 'classic_vote',
    }));
  };

  const handleVoteClassic = async (guessedOwnerId: string) => {
    if (!state) return;
    const sub = state.classicSubmissions[state.classicRevealIndex];
    if (!sub || sub.ownerId === myId) return;

    const currentBoardVotes = state.classicVotes[state.classicRevealIndex] || {};
    if (currentBoardVotes[myId]) return;

    const updatedBoardVotes = { ...currentBoardVotes, [myId]: guessedOwnerId };
    const nextVotes = { ...state.classicVotes, [state.classicRevealIndex]: updatedBoardVotes };

    const expectedVoters = state.players.filter((p) => p.id !== sub.ownerId).length;
    if (Object.keys(updatedBoardVotes).length < expectedVoters) {
      await updateState((prev) => ({ ...prev, classicVotes: nextVotes }));
      return;
    }

    // 次のティア表 or 結果発表
    if (state.classicRevealIndex + 1 < state.classicSubmissions.length) {
      await updateState((prev) => ({
        ...prev,
        classicVotes: nextVotes,
        classicRevealIndex: prev.classicRevealIndex + 1,
      }));
      return;
    }

    const scores: Record<string, number> = {};
    state.players.forEach((p) => (scores[p.id] = 0));
    state.classicSubmissions.forEach((s, idx) => {
      const bv = nextVotes[idx] || {};
      Object.entries(bv).forEach(([vid, gid]) => {
        if (gid === s.ownerId) scores[vid] = (scores[vid] || 0) + 1;
      });
    });

    await updateState((prev) => ({
      ...prev,
      classicVotes: nextVotes,
      classicScores: scores,
      phase: 'classic_result',
    }));
  };

  // D&D 共通ドロップ
  const handleDropOnRank = (rank: Rank) => {
    if (!draggedBlock || !state) return;
    if (state.phase === 'playing') {
      placeItemWerewolf(draggedBlock, rank, true);
    } else if (state.phase === 'classic_create') {
      placeItemClassic(draggedBlock, rank, true);
    }
    setDraggedBlock(null);
    setDragOverRank(null);
  };

  const formatTime = (sec: number) => {
    const s = Math.max(0, Math.floor(sec));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };

  // --- トップ画面（ルーム作成 / 参加） ---
  if (!roomId || !state) {
    return (
      <div className="min-h-screen p-4 md:p-8 flex items-center justify-center">
        <div className="max-w-md w-full space-y-6">
          <div className="text-center space-y-2">
            <div className="inline-flex items-center gap-2 bg-[#FFE066] px-4 py-1 rounded-full pop-card font-bold text-sm">
              <Crown className="w-4 h-4" /> オンライン・ティア表ゲーム
            </div>
            <h1 className="text-5xl font-black tracking-tight text-gray-900">TIER PARTY</h1>
          </div>

          <div className="bg-white rounded-3xl p-6 pop-card space-y-5">
            <div>
              <label className="block font-bold mb-1">ニックネーム</label>
              <input
                value={myName}
                onChange={(e) => setMyName(e.target.value)}
                placeholder="例：たろう"
                className="w-full p-3 rounded-xl border-2 border-gray-900 bg-[#FFFDF7] font-bold"
              />
            </div>

            {errorMsg && (
              <p className="text-sm font-bold text-[#FF6B6B] bg-red-50 p-2.5 rounded-xl border-2 border-[#FF6B6B]">
                {errorMsg}
              </p>
            )}

            <button
              onClick={createRoom}
              className="w-full py-4 rounded-2xl bg-[#69DB7C] font-black text-xl flex items-center justify-center gap-2 pop-btn"
            >
              <Plus className="w-6 h-6" /> 新しいルームを作る
            </button>

            <div className="relative flex py-1 items-center">
              <div className="flex-grow border-t-2 border-dashed border-gray-300" />
              <span className="shrink mx-3 text-xs font-black text-gray-400">または</span>
              <div className="flex-grow border-t-2 border-dashed border-gray-300" />
            </div>

            <div className="flex gap-2">
              <input
                value={roomInput}
                onChange={(e) => setRoomInput(e.target.value.toUpperCase())}
                placeholder="ルームID (例: AB12)"
                maxLength={4}
                className="flex-1 p-3 rounded-xl border-2 border-gray-900 bg-[#FFFDF7] font-black text-center tracking-widest uppercase"
              />
              <button
                onClick={joinRoom}
                className="px-5 py-3 rounded-xl bg-[#74C0FC] font-black flex items-center gap-1 pop-btn"
              >
                <LogIn className="w-5 h-5" /> 参加
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const isHost = state.hostId === myId;
  const isMyTurn = state.turnOrder[state.currentTurnIndex] === myId;
  const currentPlayer = state.players.find((p) => p.id === state.turnOrder[state.currentTurnIndex]);
  const amIWerewolf = state.werewolfId === myId;
  const discussionLeft = state.discussionEndAt ? Math.max(0, (state.discussionEndAt - nowTick) / 1000) : 0;
  const classicLeft = state.classicEndAt ? Math.max(0, (state.classicEndAt - nowTick) / 1000) : 0;

  // --- ロビー画面 ---
  if (state.phase === 'lobby') {
    return (
      <div className="min-h-screen p-4 md:p-8 flex items-center justify-center">
        <div className="max-w-2xl w-full space-y-5">
          <div className="flex items-center justify-between bg-white px-5 py-3 rounded-2xl pop-card">
            <div className="flex items-center gap-2">
              <span className="font-bold text-sm text-gray-500">ルームID:</span>
              <span className="font-black text-2xl tracking-widest text-[#FF6B6B]">{roomId}</span>
            </div>
            <button
              onClick={copyRoomId}
              className="px-3 py-1.5 rounded-xl bg-[#FFE066] font-bold text-sm flex items-center gap-1 pop-btn"
            >
              {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
              {copied ? 'コピー済み' : 'コピー'}
            </button>
          </div>

          <div className="bg-white rounded-3xl p-6 pop-card space-y-5">
            {/* 参加メンバー */}
            <div>
              <div className="flex items-center gap-2 font-bold mb-2">
                <Users className="w-5 h-5" /> 参加メンバー（{state.players.length}人）
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                {state.players.map((p) => (
                  <span
                    key={p.id}
                    style={{ backgroundColor: p.color }}
                    className="px-3 py-1.5 rounded-full border-2 border-gray-900 font-black text-sm flex items-center gap-1"
                  >
                    {p.id === state.hostId && <Crown className="w-3.5 h-3.5" />}
                    {p.name}
                    {p.id === myId && ' (あなた)'}
                  </span>
                ))}
              </div>
            </div>

            {/* モード選択 */}
            <div>
              <label className="block font-bold mb-2">ゲームモード</label>
              <div className="grid grid-cols-2 gap-3">
                <button
                  disabled={!isHost}
                  onClick={() => updateState((prev) => ({ ...prev, mode: 'werewolf' }))}
                  className={`p-3 rounded-2xl font-bold pop-btn ${
                    state.mode === 'werewolf' ? 'bg-[#FF6B6B] text-white' : 'bg-gray-100'
                  } ${!isHost ? 'opacity-80 cursor-default' : ''}`}
                >
                  ティア表人狼
                </button>
                <button
                  disabled={!isHost}
                  onClick={() => updateState((prev) => ({ ...prev, mode: 'classic' }))}
                  className={`p-3 rounded-2xl font-bold pop-btn ${
                    state.mode === 'classic' ? 'bg-[#4ECDC4] text-white' : 'bg-gray-100'
                  } ${!isHost ? 'opacity-80 cursor-default' : ''}`}
                >
                  誰のティア表か当て
                </button>
              </div>
            </div>

            {/* ジャンル */}
            <div>
              <label className="block font-bold mb-2">ジャンル</label>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                {GENRE_PRESETS.map((g) => (
                  <button
                    key={g.id}
                    disabled={!isHost}
                    onClick={() => updateState((prev) => ({ ...prev, selectedGenreId: g.id }))}
                    className={`p-2.5 rounded-xl font-bold text-sm pop-btn ${
                      state.selectedGenreId === g.id ? 'bg-[#FFE066]' : 'bg-gray-100'
                    }`}
                  >
                    {g.name}
                  </button>
                ))}
              </div>
            </div>

            {/* お題の決め方 */}
            {isHost && (
              <div className="space-y-2">
                <label className="block font-bold">お題の決め方</label>
                <div className="grid grid-cols-2 gap-3">
                  <button
                    onClick={() => updateState((prev) => ({ ...prev, topicMode: 'random' }))}
                    className={`p-3 rounded-2xl font-bold text-sm flex items-center justify-center gap-2 pop-btn ${
                      state.topicMode === 'random' ? 'bg-[#69DB7C]' : 'bg-gray-100'
                    }`}
                  >
                    <Dices className="w-4 h-4" /> おまかせランダム
                  </button>
                  <button
                    onClick={() => updateState((prev) => ({ ...prev, topicMode: 'custom' }))}
                    className={`p-3 rounded-2xl font-bold text-sm pop-btn ${
                      state.topicMode === 'custom' ? 'bg-[#74C0FC]' : 'bg-gray-100'
                    }`}
                  >
                    自分で決める
                  </button>
                </div>
                {state.topicMode === 'custom' && (
                  <input
                    value={state.customTopic}
                    onChange={(e) => updateState((prev) => ({ ...prev, customTopic: e.target.value }))}
                    placeholder="例：夏祭りの屋台で絶対に食べたいもの"
                    className="w-full p-3 rounded-xl border-2 border-gray-900 bg-[#FFFDF7] font-bold"
                  />
                )}
              </div>
            )}

            {/* 周回数（人狼モードのみ） */}
            {state.mode === 'werewolf' && (
              <div>
                <div className="flex justify-between items-center mb-2">
                  <label className="font-bold">周回数（1人あたり何回置くか）</label>
                  <span className="bg-[#FFE066] px-3 py-1 rounded-full font-black text-lg border-2 border-gray-900">
                    {state.rounds} 周
                  </span>
                </div>
                <input
                  disabled={!isHost}
                  type="range"
                  min={1}
                  max={10}
                  step={1}
                  value={state.rounds}
                  onChange={(e) => updateState((prev) => ({ ...prev, rounds: Number(e.target.value) }))}
                  className="w-full accent-[#FF6B6B] cursor-pointer"
                />
                <div className="flex justify-between px-1 text-xs font-bold mt-1">
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((num) => (
                    <span
                      key={num}
                      className={state.rounds === num ? 'text-[#FF6B6B] font-black' : 'text-gray-400'}
                    >
                      {num}
                    </span>
                  ))}
                </div>
              </div>
            )}

            {/* 制限時間（通常モードのみ） */}
            {state.mode === 'classic' && (
              <div className="flex items-center justify-between">
                <label className="font-bold">作成の制限時間（警告のみ）</label>
                <select
                  disabled={!isHost}
                  value={state.classicTimeLimitMin}
                  onChange={(e) =>
                    updateState((prev) => ({ ...prev, classicTimeLimitMin: Number(e.target.value) }))
                  }
                  className="p-2 rounded-xl border-2 border-gray-900 bg-[#FFFDF7] font-bold"
                >
                  <option value={0}>無制限</option>
                  {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((min) => (
                    <option key={min} value={min}>
                      {min}分{min === 3 ? '（標準）' : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {isHost ? (
              <button
                onClick={startGame}
                className="w-full py-4 rounded-2xl bg-[#69DB7C] font-black text-xl flex items-center justify-center gap-2 pop-btn"
              >
                <Play className="w-6 h-6 fill-current" /> ゲームスタート！
              </button>
            ) : (
              <div className="w-full py-4 rounded-2xl bg-gray-100 border-2 border-dashed border-gray-400 text-center font-bold text-gray-500">
                ホストがゲームを開始するのを待っています...
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // --- 通常モード：作成フェーズ ---
  if (state.phase === 'classic_create') {
    const alreadySubmitted = state.classicSubmissions.some((s) => s.ownerId === myId);
    return (
      <div className="min-h-screen p-4 md:p-6 max-w-4xl mx-auto space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-2xl pop-card">
          <div>
            <span className="bg-[#4ECDC4] text-white px-2.5 py-0.5 rounded-full text-xs font-black border-2 border-gray-900">
              提出済み: {state.classicSubmissions.length} / {state.players.length} 人
            </span>
            <p className="font-black text-lg mt-1">お題: {state.activeTopic}</p>
          </div>
          <div className="flex items-center gap-2">
            {state.classicTimeLimitMin > 0 ? (
              <div
                className={`px-3 py-2 rounded-xl border-2 border-gray-900 font-black flex items-center gap-1.5 ${
                  classicLeft === 0 ? 'bg-[#FF6B6B] text-white animate-pulse' : 'bg-[#FFE066]'
                }`}
              >
                {classicLeft === 0 ? <AlertTriangle className="w-4 h-4" /> : <Clock className="w-4 h-4" />}
                {classicLeft === 0 ? '時間オーバー！' : formatTime(classicLeft)}
              </div>
            ) : (
              <span className="px-3 py-2 rounded-xl border-2 border-gray-900 bg-gray-100 font-black text-sm">
                無制限
              </span>
            )}
            {isHost && (
              <button
                onClick={() => updateState((prev) => ({ ...prev, phase: 'lobby' }))}
                className="p-2 rounded-xl bg-gray-100 pop-btn"
              >
                <RotateCcw className="w-5 h-5" />
              </button>
            )}
          </div>
        </div>

        {/* ティア表本体（クリックで戻せる） */}
        <div className="bg-white rounded-2xl overflow-hidden pop-card divide-y-3 divide-gray-900">
          {RANK_CONFIG.map(({ rank, label, bg }) => {
            const items = myClassicDraft.filter((item) => item.rank === rank);
            const isOver = dragOverRank === rank;
            return (
              <div
                key={rank}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (dragOverRank !== rank) setDragOverRank(rank);
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  handleDropOnRank(rank);
                }}
                className={`flex min-h-[72px] transition ${
                  isOver ? 'bg-[#FFF3BF] ring-4 ring-inset ring-[#FF6B6B]' : ''
                }`}
              >
                <button
                  onClick={() => setSelectedRank(rank)}
                  className={`${bg} w-16 md:w-20 shrink-0 flex items-center justify-center font-black text-2xl border-r-3 border-gray-900 cursor-pointer ${
                    selectedRank === rank ? 'ring-4 ring-inset ring-gray-900' : ''
                  }`}
                >
                  {label}
                </button>
                <div className="p-2 flex flex-wrap gap-2 items-center flex-1 relative">
                  {items.map((item) => (
                    <button
                      key={item.id}
                      disabled={alreadySubmitted}
                      onClick={() => removeItemClassic(item.id)}
                      title="クリックで戻す"
                      className="px-3 py-1.5 rounded-xl bg-white border-2 border-gray-900 font-bold text-sm shadow-[2px_2px_0px_#1F2937] flex items-center gap-1.5 hover:bg-red-50 transition cursor-pointer"
                    >
                      <span>{item.text}</span>
                      {!alreadySubmitted && <span className="text-xs text-gray-400 font-black">×</span>}
                    </button>
                  ))}
                  {isOver && draggedBlock && (
                    <span className="pointer-events-none px-3 py-1.5 rounded-xl border-2 border-dashed border-[#FF6B6B] text-[#FF6B6B] font-bold text-sm">
                      ここに「{draggedBlock}」を置く
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        {alreadySubmitted ? (
          <div className="bg-white p-6 rounded-2xl pop-card text-center font-black text-lg text-[#4ECDC4]">
            提出完了！他のメンバーが終わるのを待っています...
          </div>
        ) : (
          <div className="bg-white p-5 rounded-2xl pop-card space-y-4">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex gap-1">
                {RANK_CONFIG.map(({ rank, bg }) => (
                  <button
                    key={rank}
                    onClick={() => setSelectedRank(rank)}
                    className={`w-9 h-9 rounded-lg font-black text-sm pop-btn ${
                      selectedRank === rank ? `${bg} ring-2 ring-offset-1 ring-gray-900` : 'bg-gray-100'
                    }`}
                  >
                    {rank}
                  </button>
                ))}
              </div>
              <input
                value={customText}
                onChange={(e) => setCustomText(e.target.value)}
                placeholder={`自由入力（${selectedRank}に置く）...`}
                className="flex-1 min-w-[180px] p-2.5 rounded-xl border-2 border-gray-900 bg-[#FFFDF7] font-bold"
                onKeyDown={(e) => {
                  if (e.key === 'Enter') placeItemClassic(customText, selectedRank, false);
                }}
              />
              <button
                onClick={() => placeItemClassic(customText, selectedRank, false)}
                className="px-4 py-2.5 rounded-xl bg-[#74C0FC] font-black flex items-center gap-1 pop-btn"
              >
                <Plus className="w-5 h-5" /> 置く
              </button>
            </div>

            <div className="flex flex-wrap gap-2">
              {myClassicBlocks.map((block) => (
                <button
                  key={block}
                  draggable
                  onDragStart={() => setDraggedBlock(block)}
                  onDragEnd={() => {
                    setDraggedBlock(null);
                    setDragOverRank(null);
                  }}
                  onClick={() => placeItemClassic(block, selectedRank, true)}
                  className="px-3 py-2 rounded-xl bg-[#FFE066] font-bold text-sm pop-btn cursor-grab active:cursor-grabbing"
                >
                  {block}
                </button>
              ))}
            </div>

            <button
              onClick={submitMyClassicBoard}
              className="w-full py-3.5 rounded-2xl bg-[#69DB7C] font-black text-lg flex items-center justify-center gap-2 pop-btn"
            >
              <Send className="w-5 h-5" /> このティア表を提出する
            </button>
          </div>
        )}
      </div>
    );
  }

  // --- 通常モード：投票フェーズ ---
  if (state.phase === 'classic_vote') {
    const submission = state.classicSubmissions[state.classicRevealIndex];
    const isMyBoard = submission.ownerId === myId;
    const currentBoardVotes = state.classicVotes[state.classicRevealIndex] || {};
    const myVote = currentBoardVotes[myId];

    return (
      <div className="min-h-screen p-4 md:p-6 max-w-4xl mx-auto space-y-5">
        <div className="flex items-center justify-between bg-white p-4 rounded-2xl pop-card">
          <div>
            <span className="bg-[#4ECDC4] text-white px-2.5 py-0.5 rounded-full text-xs font-black border-2 border-gray-900">
              匿名ティア表 {state.classicRevealIndex + 1} / {state.classicSubmissions.length}
            </span>
            <p className="font-black text-lg mt-1">お題: {state.activeTopic}</p>
          </div>
        </div>

        <div className="bg-white rounded-2xl overflow-hidden pop-card divide-y-3 divide-gray-900">
          {RANK_CONFIG.map(({ rank, label, bg }) => {
            const items = submission.items.filter((item) => item.rank === rank);
            return (
              <div key={rank} className="flex min-h-[72px]">
                <div
                  className={`${bg} w-16 md:w-20 shrink-0 flex items-center justify-center font-black text-2xl border-r-3 border-gray-900`}
                >
                  {label}
                </div>
                <div className="p-2 flex flex-wrap gap-2 items-center flex-1">
                  {items.map((item) => (
                    <div
                      key={item.id}
                      className="px-3 py-1.5 rounded-xl bg-white border-2 border-gray-900 font-bold text-sm shadow-[2px_2px_0px_#1F2937]"
                    >
                      {item.text}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>

        <div className="bg-white p-6 rounded-2xl pop-card space-y-4">
          {isMyBoard ? (
            <p className="text-center font-black text-lg text-[#4ECDC4]">
              これはあなたのティア表です！みんなが投票するのを待ちましょう。
            </p>
          ) : myVote ? (
            <p className="text-center font-black text-lg text-gray-500">
              投票しました！他のメンバーの投票待ち...
            </p>
          ) : (
            <>
              <h2 className="text-xl font-black text-center">これは誰のティア表？</h2>
              <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                {state.players
                  .filter((p) => p.id !== myId)
                  .map((p) => (
                    <button
                      key={p.id}
                      onClick={() => handleVoteClassic(p.id)}
                      style={{ backgroundColor: p.color }}
                      className="p-4 rounded-2xl font-black text-lg pop-btn"
                    >
                      {p.name}
                    </button>
                  ))}
              </div>
            </>
          )}
        </div>
      </div>
    );
  }

  // --- 通常モード：結果発表 ---
  if (state.phase === 'classic_result') {
    const ranked = [...state.players].sort(
      (a, b) => (state.classicScores[b.id] || 0) - (state.classicScores[a.id] || 0)
    );
    return (
      <div className="min-h-screen p-4 md:p-6 max-w-3xl mx-auto space-y-5">
        <div className="bg-white p-6 rounded-3xl pop-card text-center space-y-4">
          <div className="inline-flex items-center gap-2 bg-[#FFE066] px-4 py-1 rounded-full font-black border-2 border-gray-900">
            <Trophy className="w-5 h-5" /> 結果発表！
          </div>
          <div className="space-y-3 max-w-md mx-auto">
            {ranked.map((p, idx) => (
              <div
                key={p.id}
                style={{ backgroundColor: p.color }}
                className="p-4 rounded-2xl border-2 border-gray-900 flex items-center justify-between font-black text-lg shadow-[3px_3px_0px_#1F2937]"
              >
                <span>
                  {idx + 1}位：{p.name}
                </span>
                <span>{state.classicScores[p.id] || 0} pt</span>
              </div>
            ))}
          </div>
          {isHost && (
            <button
              onClick={() => updateState((prev) => ({ ...prev, phase: 'lobby' }))}
              className="mt-4 px-8 py-4 rounded-2xl bg-[#FFE066] font-black text-lg pop-btn"
            >
              ロビーに戻ってもう一度遊ぶ
            </button>
          )}
        </div>
      </div>
    );
  }

  // --- 人狼モード：プレイ〜議論〜投票〜ラストチャンス〜結果 ---
  return (
    <div className="min-h-screen p-4 md:p-6 max-w-4xl mx-auto space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 bg-white p-4 rounded-2xl pop-card">
        <div className="space-y-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="bg-[#FFE066] px-2.5 py-0.5 rounded-full text-xs font-black border-2 border-gray-900">
              ジャンル: {state.activeGenreName}
            </span>
            {state.phase === 'playing' && (
              <span className="bg-gray-100 px-2.5 py-0.5 rounded-full text-xs font-bold border-2 border-gray-900">
                {Math.min(Math.floor(state.currentTurnIndex / state.players.length) + 1, state.rounds)} /{' '}
                {state.rounds} 周目
              </span>
            )}
          </div>
          {state.phase === 'result' ? (
            <p className="font-black text-lg text-[#FF6B6B]">お題: {state.activeTopic}</p>
          ) : amIWerewolf ? (
            <p className="font-black text-lg text-[#FF6B6B]">あなたは人狼です！（お題は秘密）</p>
          ) : (
            <p className="font-black text-lg">お題: {state.activeTopic}</p>
          )}
        </div>

        <div className="flex items-center gap-2">
          {state.phase === 'playing' && currentPlayer && (
            <div
              style={{ backgroundColor: currentPlayer.color }}
              className="px-4 py-2 rounded-xl border-2 border-gray-900 font-black flex items-center gap-2"
            >
              <Clock className="w-4 h-4" />
              {isMyTurn ? 'あなたの番です！' : `${currentPlayer.name} の番`}
            </div>
          )}
          {state.phase === 'discussion' && (
            <div
              className={`px-4 py-2 rounded-xl border-2 border-gray-900 font-black flex items-center gap-2 ${
                discussionLeft === 0 ? 'bg-[#FF6B6B] text-white animate-pulse' : 'bg-[#FFE066]'
              }`}
            >
              {discussionLeft === 0 ? <AlertTriangle className="w-4 h-4" /> : <Clock className="w-4 h-4" />}
              {discussionLeft === 0 ? '時間オーバー！' : formatTime(discussionLeft)}
            </div>
          )}
          {isHost && (
            <button
              onClick={() => updateState((prev) => ({ ...prev, phase: 'lobby' }))}
              className="p-2 rounded-xl bg-gray-100 pop-btn"
            >
              <RotateCcw className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {/* ティア表本体 */}
      <div className="bg-white rounded-2xl overflow-hidden pop-card divide-y-3 divide-gray-900">
        {RANK_CONFIG.map(({ rank, label, bg }) => {
          const items = state.tierItems.filter((item) => item.rank === rank);
          const isOver = dragOverRank === rank;
          return (
            <div
              key={rank}
              onDragOver={(e) => {
                if (!isMyTurn) return;
                e.preventDefault();
                if (dragOverRank !== rank) setDragOverRank(rank);
              }}
              onDrop={(e) => {
                if (!isMyTurn) return;
                e.preventDefault();
                handleDropOnRank(rank);
              }}
              className={`flex min-h-[72px] transition ${
                isOver ? 'bg-[#FFF3BF] ring-4 ring-inset ring-[#FF6B6B]' : ''
              }`}
            >
              <button
                onClick={() => setSelectedRank(rank)}
                className={`${bg} w-16 md:w-20 shrink-0 flex items-center justify-center font-black text-2xl border-r-3 border-gray-900 cursor-pointer ${
                  selectedRank === rank ? 'ring-4 ring-inset ring-gray-900' : ''
                }`}
              >
                {label}
              </button>
              <div className="p-2 flex flex-wrap gap-2 items-center flex-1 relative">
                {items.map((item) => {
                  const owner = state.players.find((p) => p.id === item.ownerId);
                  return (
                    <div
                      key={item.id}
                      className="px-3 py-1.5 rounded-xl bg-white border-2 border-gray-900 font-bold text-sm flex items-center gap-2 shadow-[2px_2px_0px_#1F2937]"
                    >
                      <span>{item.text}</span>
                      <span
                        style={{ backgroundColor: owner?.color }}
                        className="text-[11px] px-1.5 py-0.5 rounded-md border border-gray-900 font-black"
                      >
                        {owner?.name}
                      </span>
                    </div>
                  );
                })}
                {isOver && draggedBlock && (
                  <span className="pointer-events-none px-3 py-1.5 rounded-xl border-2 border-dashed border-[#FF6B6B] text-[#FF6B6B] font-bold text-sm">
                    ここに「{draggedBlock}」を置く
                  </span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* 操作パネル（自分のターンのときだけ操作可能） */}
      {state.phase === 'playing' && (
        <div className="bg-white p-5 rounded-2xl pop-card space-y-4">
          {!isMyTurn ? (
            <p className="text-center font-bold text-gray-500">
              {currentPlayer?.name} さんがアイテムを置くのを待っています...
            </p>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex gap-1">
                  {RANK_CONFIG.map(({ rank, bg }) => (
                    <button
                      key={rank}
                      onClick={() => setSelectedRank(rank)}
                      className={`w-9 h-9 rounded-lg font-black text-sm pop-btn ${
                        selectedRank === rank ? `${bg} ring-2 ring-offset-1 ring-gray-900` : 'bg-gray-100'
                      }`}
                    >
                      {rank}
                    </button>
                  ))}
                </div>
                <input
                  value={customText}
                  onChange={(e) => setCustomText(e.target.value)}
                  placeholder={`自由入力（${selectedRank}に置く）...`}
                  className="flex-1 min-w-[180px] p-2.5 rounded-xl border-2 border-gray-900 bg-[#FFFDF7] font-bold"
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') placeItemWerewolf(customText, selectedRank, false);
                  }}
                />
                <button
                  onClick={() => placeItemWerewolf(customText, selectedRank, false)}
                  className="px-4 py-2.5 rounded-xl bg-[#74C0FC] font-black flex items-center gap-1 pop-btn"
                >
                  <Plus className="w-5 h-5" /> 置く
                </button>
              </div>
              <div className="flex flex-wrap gap-2">
                {state.blocks.map((block) => (
                  <button
                    key={block}
                    draggable
                    onDragStart={() => setDraggedBlock(block)}
                    onDragEnd={() => {
                      setDraggedBlock(null);
                      setDragOverRank(null);
                    }}
                    onClick={() => placeItemWerewolf(block, selectedRank, true)}
                    className="px-3 py-2 rounded-xl bg-[#FFE066] font-bold text-sm pop-btn cursor-grab active:cursor-grabbing"
                  >
                    {block}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      )}

      {state.phase === 'discussion' && (
        <div className="bg-white p-6 rounded-2xl pop-card text-center space-y-4">
          <h2 className="text-2xl font-black">議論タイム！</h2>
          <p className="font-bold text-gray-600">Discordなどで話しながら、誰が人狼か推理しましょう。</p>
          {isHost ? (
            <button
              onClick={() => updateState((prev) => ({ ...prev, phase: 'voting' }))}
              className="px-8 py-4 rounded-2xl bg-[#FF6B6B] text-white font-black text-lg inline-flex items-center gap-2 pop-btn"
            >
              <Vote className="w-5 h-5" /> 投票に進む
            </button>
          ) : (
            <p className="font-bold text-gray-400">ホストが投票を開始するのをお待ちください</p>
          )}
        </div>
      )}

      {state.phase === 'voting' && (
        <div className="bg-white p-6 rounded-2xl pop-card space-y-4">
          <h2 className="text-2xl font-black text-center">誰が人狼だと思いますか？</h2>
          {state.votes[myId] ? (
            <p className="text-center font-bold text-gray-500">
              投票しました！（{Object.keys(state.votes).length} / {state.players.length} 人）
            </p>
          ) : (
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {state.players.map((p) => (
                <button
                  key={p.id}
                  onClick={() => handleVoteWerewolf(p.id)}
                  style={{ backgroundColor: p.color }}
                  className="p-4 rounded-2xl font-black text-lg pop-btn"
                >
                  {p.name}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {state.phase === 'last_chance' && (
        <div className="bg-white p-6 rounded-2xl pop-card text-center space-y-4">
          <div className="inline-block bg-[#FF6B6B] text-white px-4 py-1 rounded-full font-black border-2 border-gray-900">
            人狼が見つかりました！
          </div>
          <h2 className="text-2xl font-black">
            {state.players.find((p) => p.id === state.accusedId)?.name} さんのラストチャンス！
          </h2>
          <p className="font-bold text-gray-600">
            口頭でお題を答えてもらい、ホスト（市民側）が判定してください。
          </p>
          {isHost && !amIWerewolf ? (
            <div className="flex justify-center gap-4 pt-2">
              <button
                onClick={() => handleLastChanceJudge(true)}
                className="px-6 py-4 rounded-2xl bg-[#69DB7C] font-black text-lg flex items-center gap-2 pop-btn"
              >
                <CheckCircle2 className="w-6 h-6" /> 正解！（人狼勝利）
              </button>
              <button
                onClick={() => handleLastChanceJudge(false)}
                className="px-6 py-4 rounded-2xl bg-[#74C0FC] font-black text-lg flex items-center gap-2 pop-btn"
              >
                <XCircle className="w-6 h-6" /> 不正解（市民勝利）
              </button>
            </div>
          ) : (
            <p className="font-bold text-gray-400">市民の判定を待っています...</p>
          )}
        </div>
      )}

      {state.phase === 'result' && (
        <div className="bg-white p-6 rounded-2xl pop-card text-center space-y-4">
          <div className="text-4xl font-black text-[#FF6B6B]">
            {state.winner === 'werewolf' ? '人狼の勝利！' : '市民の勝利！'}
          </div>
          <p className="font-bold text-lg">{state.winReason}</p>
          <div className="bg-[#FFFDF7] p-4 rounded-2xl border-2 border-gray-900 inline-block space-y-1">
            <p className="font-bold">
              人狼：
              <span className="text-[#FF6B6B] font-black">
                {state.players.find((p) => p.id === state.werewolfId)?.name}
              </span>
            </p>
            <p className="font-bold">
              お題：<span className="font-black">{state.activeTopic}</span>
            </p>
          </div>
          {isHost && (
            <div>
              <button
                onClick={() => updateState((prev) => ({ ...prev, phase: 'lobby' }))}
                className="px-8 py-4 rounded-2xl bg-[#FFE066] font-black text-lg pop-btn"
              >
                ロビーに戻ってもう一度遊ぶ
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}