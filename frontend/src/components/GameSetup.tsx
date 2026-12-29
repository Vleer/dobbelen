import React, { useState } from 'react';
import { sanitizeUsername, MAX_USERNAME_LENGTH } from '../utils/username';
import { audioService } from '../services/audioService';
import { playHoverPop } from '../utils/hoverPop';
import DiceSVG from './DiceSVG';
import GameModeSelector from './GameModeSelector';
import AiInfoModal, { AiQuestionButton, type AiDifficulty } from './AiInfoModal';
import type { GameMode } from '../types/game';

interface GameSetupProps {
  onCreateGame: (playerNames: string[], username: string, gameMode: GameMode, diceCount: number) => void;
  onMultiplayer: () => void;
  isLoading: boolean;
  error: string;
}

// Dutch names for random selection
const DUTCH_NAMES = [
  // Male
  'Geert', 'Hendrik', 'Berend', 'Arend', 'Harm', 'Jurjen', 'Lammert', 'Reinder', 'Sjoerd', 'Tonnis',
  'Egbert', 'Meindert', 'Evert', 'Wobbe', 'Klaas', 'Roelof', 'Hilko', 'Jacob', 'Tjarko', 'Willem',

  // Female
  'Aaltje', 'Trijntje', 'Antje', 'Jantje', 'Geesje', 'Hilje', 'Roelfje', 'Neeltje', 'Sietske', 'Baukje',
  'Tineke', 'Marijke', 'Anje', 'Wietske', 'Hiltje', 'Zwaantje', 'Dieuwke', 'Liesbeth', 'Fennechien', 'Janke'
];

const GameSetup: React.FC<GameSetupProps> = ({ onCreateGame, onMultiplayer, isLoading, error }) => {
  const [username, setUsername] = useState('');
  const [playerNames, setPlayerNames] = useState<string[]>(['AI Henk', 'AI Jan']);
  const [newPlayerName, setNewPlayerName] = useState('');
  type SetupAiDifficulty = AiDifficulty | 'oefa';
  const [aiCount, setAiCount] = useState(2);
  const [aiDifficulty, setAiDifficulty] = useState<SetupAiDifficulty>('easy');
  const [infoAi, setInfoAi] = useState<AiDifficulty | null>(null);
  const [gameMode, setGameMode] = useState<GameMode>('CLASSIC');
  const [diceCount, setDiceCount] = useState(5);
  // OefaBot is offered for Classic with 3 dice. Its 1v1 limit is only
  // enforced when the game starts (here: submitting creates/starts it),
  // so the option is never yanked away while configuring.
  const oefaEligible = gameMode === 'CLASSIC' && diceCount === 3;
  const sphinxEligible = gameMode === 'CLASSIC';

  // Get a random Dutch name
  const getRandomDutchName = () => {
    return DUTCH_NAMES[Math.floor(Math.random() * DUTCH_NAMES.length)];
  };

  const aiPrefix = (difficulty: SetupAiDifficulty) => {
    if (difficulty === 'hard') return '🎯AI ';
    if (difficulty === 'medium') return '🧠AI ';
    return 'AI ';
  };

  /** OefaBot keeps its own name (numbered when there are several), no Dutch names. */
  const oefaName = (index: number) => (index <= 0 ? 'OefaBot' : `OefaBot ${index + 1}`);
  /** SphinxBot also keeps its own numbered name, no Dutch names. */
  const sphinxName = (index: number) => (index <= 0 ? 'SphinxBot' : `SphinxBot ${index + 1}`);

  const addPlayer = () => {
    if (newPlayerName.trim() && playerNames.length < 8) {
      setPlayerNames([...playerNames, newPlayerName.trim()]);
      setNewPlayerName('');
    }
  };

  const removePlayer = (index: number) => {
    if (playerNames.length > 1) {
      setPlayerNames(playerNames.filter((_, i) => i !== index));
    }
  };

  const updateAiCount = (count: number) => {
    if (count >= 1 && count <= 6) {
      setAiCount(count);
      const newPlayerNames = [];
      const usedNames = new Set<string>();
      
      for (let i = 0; i < count; i++) {
        if (aiDifficulty === 'oefa') {
          newPlayerNames.push(oefaName(i));
          continue;
        }
        if (aiDifficulty === 'sphinx') {
          newPlayerNames.push(sphinxName(i));
          continue;
        }
        let name;
        do {
          name = getRandomDutchName();
        } while (usedNames.has(name));
        usedNames.add(name);
        newPlayerNames.push(`${aiPrefix(aiDifficulty)}${name}`);
      }
      setPlayerNames(newPlayerNames);
    }
  };

  // Update existing AI player names when difficulty changes
  const updateAiDifficulty = (difficulty: SetupAiDifficulty) => {
    setAiDifficulty(difficulty);
    if (difficulty === 'oefa') {
      setPlayerNames(playerNames.map((_, i) => oefaName(i)));
      return;
    }
    if (difficulty === 'sphinx') {
      setPlayerNames(playerNames.map((_, i) => sphinxName(i)));
      return;
    }
    const usedNames = new Set<string>();
    const newPlayerNames = playerNames.map(name => {
      let baseName = name.replace(/^(AI |🧠AI |🎯AI )/, '');
      if (baseName.startsWith('OefaBot') || baseName.startsWith('SphinxBot')) {
        // Leaving a named bot: give the seat a fresh Dutch name under the new prefix.
        do {
          baseName = getRandomDutchName();
        } while (usedNames.has(baseName));
      }
      usedNames.add(baseName);
      return `${aiPrefix(difficulty)}${baseName}`;
    });
    setPlayerNames(newPlayerNames);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (playerNames.length >= 1 && username.trim()) {
      // Add the human player to the list with AI opponents
      const finalPlayerNames = [username.trim(), ...playerNames];
      onCreateGame(finalPlayerNames, username.trim(), gameMode, diceCount);
    }
  };

  const interactiveSelector =
    'button, a, [role="button"], input[type="checkbox"], input[type="radio"]';

  const handleHover = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'touch') return;
    const target = e.target instanceof Element ? e.target.closest(interactiveSelector) : null;
    if (!target) return;
    if (e.relatedTarget instanceof Node && target.contains(e.relatedTarget)) return;
    playHoverPop(target);
  };

  const handleClickSound = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target instanceof Element ? e.target.closest(interactiveSelector) : null;
    if (!target) return;
    if (target instanceof HTMLButtonElement && target.disabled) return;
    if (target.getAttribute('aria-disabled') === 'true') return;
    audioService.playTap();
  };

  return (
    <div
      className="lobby-backdrop flex items-center justify-center h-full min-h-0 select-none px-2 py-2 overflow-hidden"
      onPointerOver={handleHover}
      onClick={handleClickSound}
    >
      <div className="lobby-shell p-4 md:p-5 w-full max-w-md md:max-w-lg max-h-full overflow-y-auto chat-scrollbar">
        <div className="text-center mb-3">
          <div className="lobby-dice-row flex items-end justify-center gap-1 mb-1" aria-hidden>
            <span className="-rotate-12 -translate-y-0.5">
              <DiceSVG value={5} size="xs" />
            </span>
            <span className="translate-y-0.5">
              <DiceSVG value={1} size="sm" />
            </span>
            <span className="rotate-12 -translate-y-0.5">
              <DiceSVG value={3} size="xs" />
            </span>
          </div>
          <h1 className="lobby-title text-xl md:text-3xl leading-tight">
            Liar&apos;s Dice - Endurance Round
          </h1>
          <div
            className="mx-auto mt-2 h-px w-32 md:w-44"
            style={{
              background:
                'linear-gradient(90deg, transparent, color-mix(in srgb, var(--game-highlight) 70%, transparent), transparent)',
            }}
          />
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          {/* Username Input */}
          <div className="space-y-1.5">
            <label className="lobby-section-title block">
              Your Username
            </label>
            <input
              type="text"
              value={username}
              onChange={(e) => setUsername(sanitizeUsername(e.target.value))}
              placeholder="Enter your username"
              className="lobby-input text-base"
              maxLength={MAX_USERNAME_LENGTH}
              required
            />
          </div>

          {/* Game Mode (above the Add AI section) */}
          <GameModeSelector
            gameMode={gameMode}
            diceCount={diceCount}
            onGameModeChange={setGameMode}
            onDiceCountChange={setDiceCount}
          />

          {/* Add AI section */}
          <div className="space-y-1.5 pt-1">
            <span className="lobby-section-title block">Add AI</span>
          </div>

          {/* AI Difficulty Selector */}
          <div className="space-y-1.5">
            <label className="lobby-section-title block">
              AI Difficulty
            </label>
            <div className={`grid gap-2 ${oefaEligible ? 'grid-cols-5' : sphinxEligible ? 'grid-cols-4' : 'grid-cols-3'}`}>
              {([
                { id: 'easy', title: '🎲 Easy', sub: 'Random' },
                { id: 'medium', title: '🧠 Medium', sub: 'Strategic' },
                { id: 'hard', title: '🎯 Hard', sub: 'Optimal' },
                ...(sphinxEligible
                  ? [{ id: 'sphinx', title: '🔮 SphinxBot', sub: 'Blueprint' } as const]
                  : []),
                ...(oefaEligible
                  ? [{ id: 'oefa', title: '🤖 OefaBot', sub: 'Optimal 3×3' } as const]
                  : []),
              ] as const).map((option) => (
                <div key={option.id} className="relative min-w-0">
                  <button
                    type="button"
                    onClick={() => updateAiDifficulty(option.id)}
                    className={`lobby-option interactive-press w-full px-2 py-2.5 text-center ${
                      aiDifficulty === option.id ? 'is-active' : ''
                    }`}
                  >
                    <div className="text-sm md:text-base font-extrabold">{option.title}</div>
                    <div className="text-[10px] md:text-xs mt-0.5 opacity-75">{option.sub}</div>
                  </button>
                  <AiQuestionButton
                    difficulty={option.id}
                    onOpen={setInfoAi}
                    className="absolute -top-1.5 -right-1.5 z-10 w-5 h-5 text-[10px]"
                  />
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <label className="lobby-section-title block">
              Number of AI Players (1-6)
            </label>
            <div className="grid grid-cols-6 gap-1.5">
              {[1, 2, 3, 4, 5, 6].map((count) => (
                <button
                  key={count}
                  type="button"
                  onClick={() => updateAiCount(count)}
                  className={`lobby-option interactive-press py-2 text-sm md:text-base font-extrabold tabular-nums ${
                    aiCount === count ? 'is-active' : ''
                  }`}
                >
                  {count}
                </button>
              ))}
            </div>

            <div className="space-y-1.5 pt-1">
              {playerNames.map((name, index) => (
                <div key={index} className="flex items-center gap-2">
                  <span className="lobby-card flex-1 px-3 py-2 text-xs md:text-sm truncate">
                    {name}
                  </span>
                  <button
                    type="button"
                    onClick={() => removePlayer(index)}
                    className="lobby-btn lobby-btn-danger interactive-press w-8 h-8 min-h-0 p-0 rounded-lg text-sm leading-none shrink-0"
                    aria-label="Remove player"
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          </div>

          <div className="flex gap-2">
            <input
              type="text"
              value={newPlayerName}
              onChange={(e) => setNewPlayerName(e.target.value)}
              placeholder="Add custom AI name"
              className="lobby-input flex-1 min-w-0 text-sm"
              onKeyPress={(e) => e.key === 'Enter' && (e.preventDefault(), addPlayer())}
            />
            <button
              type="button"
              onClick={addPlayer}
              className="lobby-btn lobby-btn-ghost interactive-press px-4 py-2 text-sm shrink-0"
            >
              Add
            </button>
          </div>

          {error && (
            <div className="lobby-error text-sm text-center">{error}</div>
          )}

          <button
            type="submit"
            disabled={playerNames.length < 1 || isLoading || !username.trim()}
            className="lobby-btn lobby-btn-primary interactive-press w-full py-2.5 px-4 text-base md:text-lg font-black"
          >
            {isLoading ? 'Creating Game...' : 'Start AI Game'}
          </button>
        </form>

        <div className="mt-4 text-xs md:text-sm text-center space-y-0.5" style={{ color: 'var(--game-text-muted)' }}>
          <p>Each player starts with {diceCount} dice.</p>
          {gameMode === 'LIARS_DICE' && <p>Lose a hand, lose a die — last player with dice wins. Ones are wild!</p>}
          {gameMode === 'MIXED' && <p>Rounds to 7 tokens, but losing a hand costs a die.</p>}
          {gameMode === 'CLASSIC' && <p>Take turns bidding, doubting, or calling spot-on!</p>}
        </div>

        <div className="mt-3 pt-3 border-t" style={{ borderColor: 'var(--game-border)' }}>
          <button
            onClick={onMultiplayer}
            className="lobby-btn interactive-press w-full py-3 px-4 text-base md:text-lg font-black"
          >
            🎮 Play Multiplayer Online
          </button>
          <p className="text-[11px] md:text-xs text-center mt-2" style={{ color: 'var(--game-text-muted)' }}>
            Create or join a game with friends using a shareable link
          </p>
        </div>
      </div>
      <AiInfoModal difficulty={infoAi} onClose={() => setInfoAi(null)} />
    </div>
  );
};

export default GameSetup;
