import SockJS from 'sockjs-client';
import { Client } from '@stomp/stompjs';
import { Game } from '../types/game';
import { getWsBaseUrl } from '../config/backend';
import { getPlayerToken } from '../config/playerToken';
import { normalizeGame } from '../utils/normalizeGame';
import { offlineGameEngine } from '../offline/offlineGameEngine';

export interface WebSocketCallbacks {
  onGameUpdate: (game: Game) => void;
  onPlayerLeft?: (playerName: string) => void;
  onGameCancelled?: () => void;
  onError?: (message: string) => void;
}

export class WebSocketService {
  private stompClient: Client | null = null;
  private gameId: string | null = null;
  private onGameUpdate: ((game: Game) => void) | null = null;
  private onPlayerLeft: ((playerName: string) => void) | null = null;
  private onGameCancelled: (() => void) | null = null;
  private onError: ((message: string) => void) | null = null;

  connect(gameId: string, callbacks: WebSocketCallbacks | ((game: Game) => void)) {
    if (offlineGameEngine.isLocalGame(gameId)) {
      // Offline/local games run entirely in the browser/app; no socket is needed.
      this.disconnect();
      return;
    }
    const onGameUpdate = typeof callbacks === 'function' ? callbacks : callbacks.onGameUpdate;
    const onPlayerLeft = typeof callbacks === 'function' ? undefined : callbacks.onPlayerLeft ?? undefined;
    const onGameCancelled = typeof callbacks === 'function' ? undefined : callbacks.onGameCancelled ?? undefined;
    const onError = typeof callbacks === 'function' ? undefined : callbacks.onError ?? undefined;
    console.log('WebSocketService.connect called with gameId:', gameId);

    // Reuse an existing active client for the same game and only refresh callbacks
    if (
      this.stompClient &&
      this.gameId === gameId &&
      (this.stompClient.connected || this.stompClient.active)
    ) {
      this.onGameUpdate = onGameUpdate;
      this.onPlayerLeft = onPlayerLeft ?? null;
      this.onGameCancelled = onGameCancelled ?? null;
      this.onError = onError ?? null;
      console.log('🔁 Reusing existing active STOMP client for game:', gameId);
      return;
    }

    // Avoid duplicate clients when reconnecting
    if (this.stompClient) {
      this.stompClient.deactivate();
      this.stompClient = null;
    }

    this.gameId = gameId;
    this.onGameUpdate = onGameUpdate;
    this.onPlayerLeft = onPlayerLeft ?? null;
    this.onGameCancelled = onGameCancelled ?? null;
    this.onError = onError ?? null;

    const backendUrl = getWsBaseUrl();
    const wsUrl = backendUrl ? `${backendUrl}/ws` : '/ws';

    try {
      this.stompClient = new Client({
        webSocketFactory: () => {
          console.log('Creating SockJS connection to', wsUrl);
          const socket = new SockJS(wsUrl);

          socket.onopen = () => {
            console.log('🔌 SockJS connection opened');
          };
          socket.onclose = (event: any) => {
            console.log('🔌 SockJS connection closed:', event);
          };
          socket.onerror = (error: any) => {
            console.warn('⚠️ SockJS connection warning (non-critical):', error);
          };

          return socket;
        },
        reconnectDelay: 2000,
        heartbeatIncoming: 10000,
        heartbeatOutgoing: 10000,
        connectionTimeout: 10000,
        // Presented on STOMP CONNECT; the server falls back to this when an action message
        // does not carry the token in its payload.
        connectHeaders: (() => {
          // Presented on STOMP CONNECT; the server falls back to this when an action message
          // does not carry the token in its payload.
          const token = getPlayerToken(gameId);
          const headers: { [key: string]: string } = {};
          if (token) {
            headers['X-Player-Token'] = token;
          }
          return headers;
        })(),
        onConnect: () => {
          console.log('✅ Connected to WebSocket successfully');
          
          // Subscribe to game updates
          this.stompClient?.subscribe(`/topic/game/${gameId}`, (message) => {
            try {
              const data = JSON.parse(message.body);
              console.log('📨 Received WebSocket message:', data);

              if (data.type === 'PLAYER_LEFT' && data.data?.playerName) {
                this.onPlayerLeft?.(data.data.playerName);
                return;
              }
              if (data.type === 'GAME_CANCELLED') {
                this.onGameCancelled?.();
                return;
              }
              if (data.type === 'ERROR') {
                const msg =
                  typeof data.data === 'string'
                    ? data.data
                    : data.data?.message || data.data?.error || 'Action failed';
                this.onError?.(String(msg));
                return;
              }
              if (data.type === 'GAME_UPDATED' || data.type === 'GAME_STARTED' || data.type === 'PLAYER_JOINED') {
                console.log('🎮 Processing game update:', data.data);
                if (data.data && typeof data.data === 'object' && 'showAllDice' in data.data) {
                  console.log('🟠 WEBSOCKET: Received showAllDice update:', data.data.showAllDice, 'at', new Date().toISOString());
                }
                this.onGameUpdate?.(normalizeGame(data.data));
              }
            } catch (parseError) {
              console.error('❌ Error parsing WebSocket message:', parseError);
            }
          });
          console.log('📡 Subscribed to /topic/game/' + gameId);
        },
        onStompError: (error) => {
          console.warn('⚠️ WebSocket STOMP warning (non-critical):', error);
          // Don't show STOMP errors to users as they're often non-critical
        },
        onWebSocketError: (error) => {
          console.warn('⚠️ WebSocket connection warning (non-critical):', error);
          // Don't show WebSocket errors to users as they're often non-critical
        },
        onWebSocketClose: (event) => {
          console.log('🔌 WebSocket closed:', event?.reason || 'no reason');
        },
        onDisconnect: () => {
          console.log('🔌 WebSocket disconnected');
        }
      });
      
      console.log('🚀 Activating WebSocket client...');
      this.stompClient.activate();
    } catch (error) {
      console.error('❌ Failed to create WebSocket connection:', error);
      throw error;
    }
  }

  joinGame(playerName: string) {
    if (this.stompClient && this.gameId) {
      this.stompClient.publish({
        destination: `/app/game/${this.gameId}/join`,
        body: playerName
      });
    }
  }

  sendAction(action: string, data: any, playerId: string): boolean {
    const gameId = this.gameId;
    if (gameId && offlineGameEngine.isLocalGame(gameId)) return false;
    console.log('📤 WebSocketService.sendAction called:', { action, data, playerId, gameId });
    if (this.stompClient && gameId && this.stompClient.connected) {
      // The websocket transport carries no authentication, so the server requires the same
      // per-player session token as the REST API on every action. A credential belongs to a
      // single player, so use the one for the player this action is made for.
      const token = getPlayerToken(gameId, playerId);
      const message = {
        type: action,
        data: data,
        gameId: gameId,
        playerId: playerId,
        token: token ?? null,
      };
      console.log('📤 Sending WebSocket message:', message);
      try {
        this.stompClient.publish({
          destination: `/app/game/${this.gameId}/action`,
          body: JSON.stringify(message)
        });
        console.log('✅ WebSocket message sent successfully');
        return true;
      } catch (error) {
        console.warn('⚠️ WebSocket publish failed, caller should fallback to REST:', error);
        return false;
      }
    }

    console.warn('⚠️ Cannot send WebSocket message - STOMP not connected or gameId missing');
    return false;
  }

  disconnect() {
    if (this.stompClient) {
      this.stompClient.deactivate();
      this.stompClient = null;
    }
  }
}

export const webSocketService = new WebSocketService();
