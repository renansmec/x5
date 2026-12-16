
import React, { useState, useEffect, useMemo } from 'react';
import { ViewType, Player, Season, PlayerStats, FullRankingEntry, MatchRecord } from './types';
import RankingTable from './components/RankingTable';
import AdminPanel from './components/AdminPanel';
import TeamBalancer from './components/TeamBalancer';
import MatchHistory from './components/MatchHistory';
import PlayerProfile from './components/PlayerProfile';
import { db } from './services/databaseService';
import { getRankingInsights } from './services/geminiService';
import { calculatePlayerRating, getRankFromScore, getPlayerMatchRecord } from './utils';
import { BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Cell } from 'recharts';

const ADMIN_PASSWORD = "buceta123";

const App: React.FC = () => {
  const [view, setView] = useState<ViewType>('ranking');
  const [selectedPlayerId, setSelectedPlayerId] = useState<string | null>(null);
  const [isAdminAuthenticated, setIsAdminAuthenticated] = useState<boolean>(() => {
    return sessionStorage.getItem('x5_is_admin') === 'true';
  });
  
  const [players, setPlayers] = useState<Player[]>([]);
  const [seasons, setSeasons] = useState<Season[]>([]);
  const [stats, setStats] = useState<PlayerStats[]>([]);
  const [matches, setMatches] = useState<MatchRecord[]>([]);

  const [isLoading, setIsLoading] = useState(true);
  const [selectedSeasonId, setSelectedSeasonId] = useState('');
  const [aiInsight, setAiInsight] = useState<string>('');
  const [loadingAi, setLoadingAi] = useState(false);
  const [adminPasswordInput, setAdminPasswordInput] = useState('');
  const [loginError, setLoginError] = useState(false);

  const [chartMetric, setChartMetric] = useState<'score' | 'kd'>('score');
  const [cloudError, setCloudError] = useState<string>('');

  // Busca dados automaticamente ao carregar
  const fetchData = async () => {
    setIsLoading(true);
    setCloudError('');

    try {
      // Teste explícito para ver o erro
      let matchesError = '';
      try {
        await db.getMatches();
      } catch(e: any) {
        matchesError = e.message || String(e);
      }

      const [cloudPlayers, cloudSeasons, cloudStats, cloudMatchesRaw] = await Promise.all([
        db.getPlayers(),
        db.getSeasons(),
        db.getStats(),
        db.getMatches()
      ]);
      
      let cloudMatches = cloudMatchesRaw;
      if (cloudMatchesRaw && cloudMatchesRaw.length > 0 && cloudMatchesRaw[0]._error) {
        setCloudError(`Erro ao buscar partidas do banco de dados: ${cloudMatchesRaw[0].message}`);
        cloudMatches = [];
      } else if (!cloudMatchesRaw) {
        setCloudError(`Nenhum dado de partidas retornado. Verifique a API.`);
        cloudMatches = [];
      }

      console.log("=== API RESPONSE ===");
      console.log("Matches:", cloudMatches);

      if (cloudPlayers && cloudSeasons && cloudStats) {
        setPlayers(cloudPlayers || []);
        setSeasons(cloudSeasons || []);
        setStats(cloudStats || []);
        setMatches(cloudMatches || []);

        // Seleciona automaticamente a última temporada alimentada
        if (cloudSeasons && cloudSeasons.length > 0 && !selectedSeasonId) {
          setSelectedSeasonId(cloudSeasons[0].id);
        }
      }
    } catch (error) {
      console.error("Erro ao buscar dados:", error);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchData();
  }, []);

  const handleAdminLogin = (e: React.FormEvent) => {
    e.preventDefault();
    if (adminPasswordInput === ADMIN_PASSWORD) {
      setIsAdminAuthenticated(true);
      sessionStorage.setItem('x5_is_admin', 'true');
      setLoginError(false);
      setAdminPasswordInput('');
    } else {
      setLoginError(true);
    }
  };

  const handleResetData = async () => {
    if (window.confirm("ATENÇÃO: Isso apagará TODOS os dados do banco de dados na nuvem. Continuar?")) {
      setIsLoading(true);
      await db.clearDatabase();
      window.location.reload();
    }
  };

  // Determina o nome da última temporada cadastrada para o rodapé
  const latestSeasonName = useMemo(() => {
    if (seasons.length === 0) return 'SEASON';
    // O array de temporadas já vem ordenado por mais recente primeiro (ou com id mais recente)
    return seasons[0]?.name || 'SEASON';
  }, [seasons]);

  const currentRanking: FullRankingEntry[] = useMemo(() => {
    if (!selectedSeasonId) return [];

    const currentStats = stats
      .filter(s => s.seasonId === selectedSeasonId)
      .map(s => {
        const player = players.find(p => p.id === s.playerId);
        const kdValue = s.deaths === 0 ? s.kills : s.kills / s.deaths;
        const damagePerMatch = s.matches === 0 ? 0 : s.damage / s.matches;

        // Calcula Vitórias, Derrotas e Taxa de Vitória reais das partidas cadastradas
        const { wins, losses, winRate, total } = getPlayerMatchRecord(
          s.playerId,
          player?.nick || '',
          selectedSeasonId,
          matches
        );

        // Se houver partidas registradas, usa o winRate real; se só houver estatísticas brutas manuais, usa neutro 50%
        const effectiveWinRate = total > 0 ? winRate : 50;

        const { score } = calculatePlayerRating({
          kills: s.kills,
          deaths: s.deaths,
          assists: s.assists,
          damage: s.damage,
          matches: s.matches,
          hsPercent: s.hsPercent || 0,
          wins,
          losses,
          winRate: effectiveWinRate
        });

        const patent = getRankFromScore(score);

        return {
          ...s,
          nick: player?.nick || 'Desconhecido',
          avatarUrl: player?.avatarUrl,
          steamUrl: player?.steamUrl,
          kd: Number(kdValue.toFixed(2)),
          kda: Number(((s.kills + s.assists * 0.35) / Math.max(1, s.deaths)).toFixed(2)),
          damagePerMatch: Math.round(damagePerMatch),
          hsPercent: s.hsPercent || 0,
          wins,
          losses,
          winRate: total > 0 ? winRate : 0,
          score,
          patent
        };
      })
      .sort((a, b) => b.score - a.score); // Ordena por padrão pelo Rating X5 equilibrado

    return currentStats;
  }, [stats, selectedSeasonId, players, seasons, matches]);

  // Filtra dados para o gráfico
  const chartData = useMemo(() => {
    return currentRanking;
  }, [currentRanking]);

 // Admin Actions Handlers
  const handleAddPlayer = (nick: string, steamUrl?: string, avatarUrl?: string) => setPlayers(prev => [...prev, { id: `p${Date.now()}`, nick, steamUrl, avatarUrl }]);
  
  const handleEditPlayer = (id: string, newNick: string, steamUrl?: string, avatarUrl?: string) => {
    setPlayers(prev => prev.map(p => p.id === id ? { ...p, nick: newNick, steamUrl, avatarUrl } : p));
  };
  
  const handleDeletePlayer = (id: string) => {
    setPlayers(prev => prev.filter(p => p.id !== id));
    setStats(prev => prev.filter(s => s.playerId !== id));
  };
  
  const handleAddSeason = (name: string) => {
    const id = `s${Date.now()}`;
    setSeasons(prev => [{ id, name }, ...prev]); 
    if (!selectedSeasonId) setSelectedSeasonId(id);
  };
  
  const handleDeleteSeason = (id: string) => {
    setSeasons(prev => prev.filter(s => s.id !== id));
    setStats(prev => prev.filter(s => s.seasonId !== id));
    if(selectedSeasonId === id && seasons.length > 1) setSelectedSeasonId(seasons[1].id);
    else if(selectedSeasonId === id) setSelectedSeasonId('');
  };

  const handleUpdateStats = (entry: Omit<PlayerStats, 'id'>) => {
    setStats(prev => {
      const newStats = [...prev];
      const idx = newStats.findIndex(s => s.playerId === entry.playerId && s.seasonId === entry.seasonId);
      if (idx > -1) {
        newStats[idx] = { 
          ...newStats[idx], 
          matches: newStats[idx].matches + entry.matches,
          kills: newStats[idx].kills + entry.kills,
          deaths: newStats[idx].deaths + entry.deaths,
          assists: newStats[idx].assists + entry.assists,
          damage: newStats[idx].damage + entry.damage,
          hsPercent: Math.round(((newStats[idx].hsPercent || 0) * newStats[idx].matches + (entry.hsPercent || 0)) / (newStats[idx].matches + entry.matches))
        };
      } else {
        newStats.push({ ...entry, id: `st${Date.now()}_${Math.random().toString(36).substr(2, 9)}` });
      }
      return newStats;
    });
  };



  // Nova função para sobrescrever dados (Editar/Corrigir)
  const handleOverwriteStats = (entry: Omit<PlayerStats, 'id'>) => {
    setStats(prev => {
      const newStats = [...prev];
      const idx = newStats.findIndex(s => s.playerId === entry.playerId && s.seasonId === entry.seasonId);
      if (idx > -1) {
        // Substitui os valores completamente
        newStats[idx] = { 
          ...newStats[idx], 
          matches: entry.matches,
          kills: entry.kills,
          deaths: entry.deaths,
          assists: entry.assists,
          damage: entry.damage,
          hsPercent: entry.hsPercent
        };
      } else {
        // Se não existir, cria
        newStats.push({ ...entry, id: `st${Date.now()}_${Math.random().toString(36).substr(2, 9)}` });
      }
      return newStats;
    });
  };


  const handleAddMatch = async (match: MatchRecord, updatedStats: PlayerStats[]) => {
    const newMatches = [match, ...matches];
    setMatches(newMatches);
    setStats(updatedStats);
    
    try {
      await db.saveMatch(match);
      await db.syncDatabase(players, seasons, updatedStats, newMatches);
    } catch (e: any) {
      console.error(e);
      const errMsg = e.message || "Erro desconhecido";
      let alertMsg = `❌ Erro ao salvar partida na nuvem. Os dados estão apenas no seu navegador.\nErro: ${errMsg}`;
      
      if (errMsg.includes("PGRST204") || errMsg.includes("column") || errMsg.includes("PGRST102") || errMsg.includes("does not exist")) {
        alertMsg = `❌ ERRO DE BANCO DE DADOS: Você precisa atualizar as tabelas do seu banco de dados adicionando as novas colunas, a tabela Matches e dar permissão de acesso!\n\nRode este SQL no SQL Editor do Supabase:\n\nALTER TABLE stats ADD COLUMN IF NOT EXISTS kills int DEFAULT 0;\nALTER TABLE stats ADD COLUMN IF NOT EXISTS deaths int DEFAULT 0;\nALTER TABLE stats ADD COLUMN IF NOT EXISTS assists int DEFAULT 0;\nALTER TABLE stats ADD COLUMN IF NOT EXISTS damage int DEFAULT 0;\nALTER TABLE stats ADD COLUMN IF NOT EXISTS "hsPercent" int DEFAULT 0;\n\nCREATE TABLE IF NOT EXISTS matches (\n  id text PRIMARY KEY,\n  "seasonId" text REFERENCES seasons(id) ON DELETE CASCADE,\n  map text,\n  "team1Name" text,\n  "team2Name" text,\n  "team1Score" int,\n  "team2Score" int,\n  "winningTeam" text,\n  date text,\n  players jsonb\n);\n\nGRANT ALL ON TABLE matches TO anon;\nGRANT ALL ON TABLE matches TO authenticated;`;
      }
      
      if (errMsg.includes("row level security") || errMsg.includes("RLS")) {
         alertMsg = `❌ ERRO RLS: A RLS da tabela 'matches' está bloqueando a alteração. Desative a RLS ou crie uma policy no Supabase!`;
      }
      
      alert(alertMsg);
    }
  };

  const handlePublishToCloud = async () => {
    setIsLoading(true);
    try {
      // Usa o novo método sincronizado que usa UPSERT em vez de deletar
      await db.syncDatabase(players, seasons, stats, matches);
      alert("✅ Dados sincronizados com sucesso na nuvem! (Sem sobrescrever ou apagar dados antigos)");
    } catch (e: any) {
      console.error(e);
      const errMsg = e.message || "Erro desconhecido";
      
      let alertMsg = `❌ Falha ao publicar (Sincronização abortada):\nErro: ${errMsg}`;
      
      if (errMsg.includes("PGRST204") || errMsg.includes("column") || errMsg.includes("PGRST102") || errMsg.includes("does not exist")) {
        alertMsg = `❌ ERRO DE BANCO DE DADOS: Ocorreu um erro ao sincronizar com o Supabase.\n\nVocê precisa atualizar as tabelas do seu banco de dados adicionando as novas colunas, a tabela Matches e dar permissão de acesso!\n\nRode este SQL no SQL Editor do Supabase:\n\nALTER TABLE stats ADD COLUMN IF NOT EXISTS kills int DEFAULT 0;\nALTER TABLE stats ADD COLUMN IF NOT EXISTS deaths int DEFAULT 0;\nALTER TABLE stats ADD COLUMN IF NOT EXISTS assists int DEFAULT 0;\nALTER TABLE stats ADD COLUMN IF NOT EXISTS damage int DEFAULT 0;\nALTER TABLE stats ADD COLUMN IF NOT EXISTS "hsPercent" int DEFAULT 0;\n\nCREATE TABLE IF NOT EXISTS matches (\n  id text PRIMARY KEY,\n  "seasonId" text REFERENCES seasons(id) ON DELETE CASCADE,\n  map text,\n  "team1Name" text,\n  "team2Name" text,\n  "team1Score" int,\n  "team2Score" int,\n  "winningTeam" text,\n  date text,\n  players jsonb\n);\n\nGRANT ALL ON TABLE matches TO anon;\nGRANT ALL ON TABLE matches TO authenticated;`;
      }
      
      if (errMsg.includes("row level security") || errMsg.includes("RLS")) {
         alertMsg = `❌ ERRO RLS: A RLS da tabela 'matches' está bloqueando a alteração. Desative a RLS ou crie uma policy no Supabase!`;
      }
      
      alert(alertMsg);
    } finally {
      setIsLoading(false);
    }
  };

  const generateAICommentary = async () => {
    if (currentRanking.length === 0) return;
    setLoadingAi(true);
    const seasonName = seasons.find(s => s.id === selectedSeasonId)?.name || 'Temporada';
    const insight = await getRankingInsights(currentRanking, seasonName);
    setAiInsight(insight);
    setLoadingAi(false);
  };

  if (isLoading && view === 'ranking' && players.length === 0) {
    return (
      <div className="min-h-screen bg-slate-950 flex flex-col items-center justify-center text-slate-400 font-gaming">
        <div className="w-12 h-12 border-2 border-purple-500 border-t-transparent rounded-full animate-spin mb-4"></div>
        <p className="text-sm tracking-widest uppercase opacity-50">Carregando X5 Ranking...</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 pb-20">
      <header className="sticky top-0 z-50 bg-slate-900/90 backdrop-blur-md border-b border-slate-800 px-6 py-4 shadow-xl">
        <div className="max-w-7xl mx-auto flex items-center justify-between">
          <div className="flex items-center gap-4 cursor-pointer" onClick={() => { setView('ranking'); fetchData(); }}>
            <div className="w-10 h-10 bg-emerald-600 rounded-lg flex items-center justify-center font-gaming text-2xl font-bold italic shadow-lg bg-gradient-to-r from-purple-700 to-purple-400">X5</div>
            <div className="hidden sm:block">
              <h1 className="text-xl font-gaming font-bold tracking-tight bg-gradient-to-r from-purple-400 to-blue-400 bg-clip-text text-transparent">
                DOS AMIGOS
              </h1>
              
            </div>
          </div>
          
          <nav className="flex items-center gap-2 bg-slate-800 p-1 rounded-xl border border-slate-700 overflow-x-auto">
            <button onClick={() => setView('ranking')} className={`px-4 sm:px-6 py-2 rounded-lg font-bold transition-all text-xs sm:text-sm whitespace-nowrap ${view === 'ranking' ? 'bg-purple-600 text-white shadow-lg' : 'text-slate-400 hover:text-slate-200'}`}>Ranking</button>
            <button onClick={() => setView('history')} className={`px-4 sm:px-6 py-2 rounded-lg font-bold transition-all text-xs sm:text-sm whitespace-nowrap ${view === 'history' ? 'bg-purple-600 text-white shadow-lg' : 'text-slate-400 hover:text-slate-200'}`}>Histórico</button>
            <button onClick={() => setView('balancer')} className={`px-4 sm:px-6 py-2 rounded-lg font-bold transition-all text-xs sm:text-sm whitespace-nowrap ${view === 'balancer' ? 'bg-purple-600 text-white shadow-lg' : 'text-slate-400 hover:text-slate-200'}`}>Sortear times</button>
            <a 
              href="https://x5-gilt.vercel.app/" 
               
              rel="noopener noreferrer" 
              className="px-3.5 sm:px-5 py-2 rounded-lg font-bold transition-all text-xs sm:text-sm whitespace-nowrap text-slate-400 hover:text-slate-200 hover:bg-slate-700/50 flex items-center gap-1"
            >
              Voltar à tabela x5 <span className="text-[10px]">↗</span>
            </a>
            <button 
              onClick={() => { setView('admin'); setSelectedMatchId(null); }} 
              className={`px-3.5 sm:px-5 py-2 rounded-lg font-bold transition-all text-xs sm:text-sm whitespace-nowrap flex items-center gap-1.5 ${view === 'admin' ? 'bg-purple-600 text-white shadow-lg' : 'text-slate-400 hover:text-slate-200'}`}
            >
            <button onClick={() => setView('admin')} className={`px-4 sm:px-6 py-2 rounded-lg font-bold transition-all text-xs sm:text-sm whitespace-nowrap ${view === 'admin' ? 'bg-purple-600 text-white shadow-lg' : 'text-slate-400 hover:text-slate-200'}`}>Admin</button>

          </nav>
        </div>
      </header>

      <main className="max-w-7xl mx-auto px-6 mt-8">
        {cloudError && (
          <div className="bg-red-500/20 border-l-4 border-red-500 p-4 mb-4 rounded-r-lg">
            <p className="text-red-400 font-bold mb-1">⚠️ ALERTA DO SISTEMA (Envie Print para IA):</p>
            <p className="text-white whitespace-pre-wrap font-mono text-xs">{cloudError}</p>
          </div>
        )}
        {view === 'ranking' ? (
          <div className="space-y-8 animate-in fade-in duration-500">
             <div className="flex flex-col md:flex-row items-center justify-between gap-6">
                <div className="w-full md:w-auto">
                  <label className="text-xs font-bold text-slate-500 uppercase tracking-widest mb-2 block">Selecione a temporada</label>
                  <select 
                    value={selectedSeasonId} 
                    onChange={(e) => setSelectedSeasonId(e.target.value)} 
                    className="w-full md:w-72 bg-slate-900 border border-slate-700 rounded-xl px-4 py-3 font-bold text-slate-200 outline-none focus:ring-2 focus:ring-purple-500 shadow-xl"
                  >
                    {seasons.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                    {seasons.length === 0 && <option value="">Nenhuma temporada encontrada</option>}
                  </select>
                </div>
               
             </div>

             {aiInsight && (
               <div className="bg-slate-900 border border-emerald-500/20 p-6 rounded-2xl shadow-2xl animate-in slide-in-from-top-4">
                 <h3 className="text-emerald-400 font-bold mb-2">✨ Insight da IA</h3>
                 <div className="text-slate-300 italic whitespace-pre-wrap">{aiInsight}</div>
                 <button onClick={() => setAiInsight('')} className="mt-4 text-[10px] text-slate-500 uppercase hover:text-slate-300 underline">Fechar</button>
               </div>
             )}

             {currentRanking.length > 0 ? (
               <div className="space-y-10">
                 <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
                    <div className="lg:col-span-3 bg-slate-900/50 p-6 rounded-2xl border border-slate-800 flex flex-col justify-between">
                      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                        <div className="flex items-center gap-2">
                          <span className="w-2.5 h-2.5 rounded-full bg-purple-500 animate-pulse"></span>
                          <h3 className="font-gaming text-lg font-bold text-slate-200">
                            {chartMetric === 'score' ? 'Rating X5 (Desempenho Equilibrado)' : 'K/D Ratio Tradicional'}
                          </h3>
                        </div>
                        <div className="flex items-center bg-slate-800/80 p-1 rounded-xl border border-slate-700 text-xs">
                          <button 
                            onClick={() => setChartMetric('score')}
                            className={`px-3 py-1.5 rounded-lg font-bold transition-all ${chartMetric === 'score' ? 'bg-purple-600 text-white shadow-md' : 'text-slate-400 hover:text-white'}`}
                          >
                            ⭐ Rating X5
                          </button>
                          <button 
                            onClick={() => setChartMetric('kd')}
                            className={`px-3 py-1.5 rounded-lg font-bold transition-all ${chartMetric === 'kd' ? 'bg-purple-600 text-white shadow-md' : 'text-slate-400 hover:text-white'}`}
                          >
                            🎯 K/D
                          </button>
                        </div>
                      </div>
                      <div className="h-[280px]">
                        <ResponsiveContainer width="100%" height="100%">
                          <BarChart data={chartData}>
                            <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" vertical={false} />
                            <XAxis dataKey="nick" stroke="#64748b" fontSize={12} tickLine={false} axisLine={false} />
                            <YAxis stroke="#64748b" fontSize={12} tickLine={false} axisLine={false} />
                            <Tooltip 
                              contentStyle={{ backgroundColor: '#0f172a', border: '1px solid #334155', borderRadius: '12px' }} 
                              itemStyle={{ color: '#d6d6d6' }}
                              formatter={(val: any) => [
                                chartMetric === 'score' ? `${val} (Rating X5)` : `${val} (K/D)`,
                                chartMetric === 'score' ? 'Pontuação' : 'K/D'
                              ]}
                            />
                            <Bar dataKey={chartMetric} radius={[6, 6, 0, 0]} barSize={36}>
                               {chartData.map((entry, index) => {
                                 const val = chartMetric === 'score' ? entry.score : entry.kd;
                                 const fill = val >= 1.70 ? '#10b981' : val >= 1.20 ? '#a855f7' : val >= 0.95 ? '#3b82f6' : '#f43f5e';
                                 return <Cell key={`cell-${index}`} fill={fill} />;
                               })}
                            </Bar>
                          </BarChart>
                        </ResponsiveContainer>
                      </div>
                   </div>
                   <div className="bg-slate-900 border border-slate-800 p-8 rounded-2xl flex flex-col justify-center items-center text-center shadow-xl">
                      <div className="mb-6">
                        <p className="text-slate-500 uppercase text-xs font-bold mb-1">Kills total</p>
                        <p className="text-5xl font-gaming font-bold text-emerald-400">
                          {currentRanking.reduce((acc, curr) => acc + curr.kills, 0)}
                        </p>
                      </div>
                      <div className="w-full h-px bg-slate-800 my-4"></div>
                      <div>
                        <p className="text-slate-500 uppercase text-xs font-bold mb-1">Dano Total</p>
                        <p className="text-3xl font-gaming font-bold text-orange-400">
                          {(currentRanking.reduce((acc, curr) => acc + curr.damage, 0)).toLocaleString('pt-BR')}
                        </p>
                      </div>
                   </div>
                 </div>
                 <RankingTable 
                   data={currentRanking} 
                   onPlayerClick={(playerId) => { setSelectedPlayerId(playerId); setView('profile'); }} 
                   seasonId={selectedSeasonId}
                 />
               </div>
             ) : (
               <div className="text-center py-32 bg-slate-900/30 border border-slate-800 rounded-3xl border-dashed">
                 <p className="text-slate-500 text-lg italic">
                    {players.length === 0 ? 'Conectando ao banco de dados...' : 'Sem dados para esta temporada.'}
                 </p>
               </div>
             )}
          </div>
        ) : view === 'history' ? (
          <MatchHistory matches={matches} players={players} seasons={seasons} selectedSeasonId={selectedSeasonId} />
        ) : view === 'profile' ? (
          <PlayerProfile 
            playerId={selectedPlayerId}
            players={players}
            stats={stats}
            seasons={seasons}
            matches={matches}
            initialSeasonId={selectedSeasonId}
            onClose={() => { setView('ranking'); setSelectedPlayerId(null); }}
          />
        ) : view === 'balancer' ? (
          <TeamBalancer players={players} seasons={seasons} stats={stats} matches={matches} />
          
        ) : !isAdminAuthenticated ? (
          <div className="max-w-md mx-auto mt-20 p-10 bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl animate-in zoom-in-95">
            <h2 className="text-2xl font-gaming font-bold text-center mb-6 text-purple-400">Autenticação master</h2>
            <form onSubmit={handleAdminLogin} className="space-y-4">
              <input 
                type="password" 
                value={adminPasswordInput} 
                onChange={(e) => {setAdminPasswordInput(e.target.value); setLoginError(false);}} 
                placeholder="Senha de Acesso" 
                className={`w-full bg-slate-800 border ${loginError ? 'border-rose-500' : 'border-slate-700'} rounded-xl px-4 py-4 font-bold text-slate-200 outline-none focus:ring-2 focus:ring-purple-500 transition-all`}
                autoFocus 
              />
              <button type="submit" className="w-full bg-purple-600 hover:bg-purple-700 py-4 rounded-xl font-bold shadow-lg transition-all">Acessar Painel</button>
            </form>
          </div>
        ) : (
          <AdminPanel 
            players={players} seasons={seasons} stats={stats}
            onAddPlayer={handleAddPlayer} onDeletePlayer={handleDeletePlayer}
            onAddSeason={handleAddSeason} onDeleteSeason={handleDeleteSeason}
            onUpdateStats={handleUpdateStats} 
            onOverwriteStats={handleOverwriteStats}
            onEditPlayer={handleEditPlayer}
            onResetData={handleResetData} onSetView={setView}
            onEditSeason={() => {}}
            onPublish={handlePublishToCloud}
            onAddMatch={handleAddMatch}
            globalSelectedSeasonId={selectedSeasonId}
            setGlobalSelectedSeasonId={setSelectedSeasonId}
          />
        )}
      </main>

      <footer className="fixed bottom-0 left-0 w-full bg-slate-900/80 backdrop-blur-md border-t border-slate-800/50 py-3 text-center z-40">
        <p className="text-[10px] text-slate-500 font-bold uppercase tracking-widest">
          X5 dos Amigos &bull; {latestSeasonName}
        </p>
      </footer>
    </div>
  );
};

export default App;
