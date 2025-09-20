import { AppServer, AppSession, ViewType, AuthenticatedRequest, PhotoData } from '@mentra/sdk';
import { Request, Response } from 'express';
import * as ejs from 'ejs';
import * as path from 'path';
import { 
    PokerGameManager, 
    PokerAnalysisService, 
    PokerAudioService,
    PokerActionService,
    StoredPhoto,
    PokerGameState,
    PokerAction
} from './poker';

// Load configuration from environment variables
const PACKAGE_NAME = process.env.PACKAGE_NAME || "com.example.pokerassist";
const MENTRAOS_API_KEY = process.env.MENTRAOS_API_KEY || (() => { 
  throw new Error('MENTRAOS_API_KEY is required'); 
})();
const GEMINI_API_KEY = process.env.GEMINI_API_KEY || (() => { 
  throw new Error('GEMINI_API_KEY is required'); 
})();
const PORT = parseInt(process.env.PORT || "3000");


/**
 * PokerApp - A MentraOS application that captures photos and analyzes them with Gemini Live API
 * Extends AppServer to handle sessions and user interactions with webview functionality
 */
class PokerApp extends AppServer {
    private pokerGameManager: PokerGameManager;
    private pokerAnalysisService: PokerAnalysisService;
    private pokerAudioService: PokerAudioService;
    private pokerActionService: PokerActionService;
    private processedTranscriptions: Set<string> = new Set(); // Track processed transcriptions
    private lastGeminiAdvice: string | null = null; // Track last Gemini advice spoken

    constructor() {
        super({
            packageName: PACKAGE_NAME,
            apiKey: MENTRAOS_API_KEY,
            port: PORT,
        });
        
        // Initialize poker services
        this.pokerGameManager = new PokerGameManager(this.logger);
        this.pokerAnalysisService = new PokerAnalysisService(GEMINI_API_KEY);
        this.pokerAudioService = new PokerAudioService();
        this.pokerActionService = new PokerActionService(this.logger);
        
        this.setupWebviewRoutes();
    }

    /**
     * Handle new session connections
     */
    protected async onSession(session: AppSession, sessionId: string, userId: string): Promise<void> {
        session.logger.info(`New session: ${sessionId} for user ${userId}`);

        // Take photo when button is pressed
        session.events.onButtonPress(async (button) => {
            this.logger.info(`Button pressed: ${button.buttonId}, type: ${button.pressType}`);

            try {
                const photo = await session.camera.requestPhoto();
                this.logger.info(`Photo taken for user ${userId}, timestamp: ${photo.timestamp}`);
                this.pokerGameManager.cachePhoto(photo, userId);

                // Convert to base64 for analysis
                const base64Photo = photo.buffer.toString('base64');

                this.processPhoto(session, base64Photo);
            } catch (error) {
                this.logger.error(`Error taking photo: ${error}`);
            }
        });

        // Play audio when session begins
        try {
            const result = await session.audio.speak("Poker Assist is ready.");
            this.pokerAudioService.logAudioResult(result, "App started audio played successfully", "Failed to play app started audio", session.logger);
        } catch (error) {
            session.logger.error("Exception during app started audio:", error);
        }

        // Set up voice command and action detection
        this.setupVoiceCommands(session);

        // Log when the session is disconnected
        session.events.onDisconnected(() => {
            session.logger.info(`Session ${sessionId} disconnected.`);
        });
    }

    /**
     * Set up voice command listeners and action detection
     * @param session - The app session instance
     */
    private setupVoiceCommands(session: AppSession): void {
        // Listen for transcription events to detect actions and commands
        session.events.onTranscription(async (transcription) => {
            // Only process final transcriptions for action detection
            if (transcription.isFinal) {
                const text = transcription.text.trim();
                
                // Ignore if this matches the last Gemini advice
                if (this.lastGeminiAdvice && text === this.lastGeminiAdvice) {
                    session.logger.info(`🛑 Ignored Gemini advice transcription: "${text}"`);
                    return;
                }
                
                // Check for duplicate transcription processing
                const transcriptionKey = `${session.userId}:${text}`;
                if (this.processedTranscriptions.has(transcriptionKey)) {
                    session.logger.info(`🔄 Duplicate transcription ignored: "${text}"`);
                    return;
                }
                
                // Add to processed set (with cleanup after 10 seconds)
                this.processedTranscriptions.add(transcriptionKey);
                setTimeout(() => {
                    this.processedTranscriptions.delete(transcriptionKey);
                }, 10000);
                
                session.logger.info(`🎤 Transcription received: "${text}"`);

                // Detect poker actions
                const actions = this.pokerActionService.detectActions(text);
                this.pokerActionService.logActions(actions, text);

                // Process detected actions (only those with sufficient confidence)
                const confidentActions = actions.filter(action => action.confidence >= 0.6);
                
                if (confidentActions.length === 0 && actions.length > 0) {
                    session.logger.info(`⚠️ Actions detected but confidence too low: ${actions.map(a => `${a.text} (${(a.confidence * 100).toFixed(0)}%)`).join(', ')}`);
                }

                for (const action of confidentActions) {
                    // Add action to game state
                    this.pokerGameManager.addAction(session.userId, action);

                    // Handle special commands
                    if (action.type === 'game_state' && action.text.includes('new hand')) {
                        // New hand command - reset game state
                        this.pokerGameManager.resetGameState(session.userId);
                        try {
                            const result = await session.audio.speak("New hand started. Ready for the next deal.");
                            this.pokerAudioService.logAudioResult(result, "New hand audio played successfully", "Failed to play new hand audio", session.logger);
                        } catch (error) {
                            session.logger.error("Exception during new hand audio:", error);
                        }
                    } else if (action.type === 'analysis' && action.text.includes('analyze')) {
                        // Analysis request - provide current state analysis
                        const gameState = this.pokerGameManager.getGameState(session.userId);
                        const analysisText = this.generateStateAnalysis(gameState);
                        try {
                            const result = await session.audio.speak(analysisText);
                            this.pokerAudioService.logAudioResult(result, "State analysis audio played successfully", "Failed to play state analysis audio", session.logger);
                        } catch (error) {
                            session.logger.error("Exception during state analysis audio:", error);
                        }
                    }
                    // No audio feedback for betting actions
                }
                // After processing a user action, clear the lastGeminiAdvice
                this.lastGeminiAdvice = null;
            }
        });
    }

    /**
     * Generate analysis of current game state
     */
    private generateStateAnalysis(gameState: PokerGameState): string {
        let analysis = `Current street: ${gameState.currentStreet}. `;
        
        if (gameState.holeCards.length > 0) {
            analysis += `Your hole cards: ${gameState.holeCards.join(', ')}. `;
        }
        
        if (gameState.communityCards.length > 0) {
            analysis += `Community cards: ${gameState.communityCards.join(', ')}. `;
        }
        
        if (gameState.position) {
            analysis += `Position: ${gameState.position.replace('_', ' ')}. `;
        }
        
        if (gameState.potSize) {
            analysis += `Pot size: $${gameState.potSize}. `;
        }
        
        if (gameState.lastAction) {
            analysis += `Last action: ${gameState.lastAction}. `;
        }
        
        // Add action history context
        const totalHeroActions = gameState.heroActions.length;
        const totalVillainActions = gameState.villainActions.length;
        
        if (totalHeroActions > 0 || totalVillainActions > 0) {
            analysis += `Action summary: You've made ${totalHeroActions} action${totalHeroActions !== 1 ? 's' : ''}, opponent has made ${totalVillainActions} action${totalVillainActions !== 1 ? 's' : ''}. `;
        }
        
        // Add current street actions
        const currentStreetActions = gameState.streetActions[gameState.currentStreet];
        if (currentStreetActions && currentStreetActions.length > 0) {
            analysis += `This street: ${currentStreetActions.join(', ')}. `;
        }
        
        // Add confidence level
        analysis += `Confidence: ${(gameState.confidence * 100).toFixed(0)}%. `;
        
        return analysis;
    }

    /**
     * Generate feedback for detected actions
     */
    private generateActionFeedback(action: PokerAction, userId: string): string {
        const gameState = this.pokerGameManager.getGameState(userId);
        
        if (action.type === 'betting') {
            const playerText = action.player === 'hero' ? 'You' : action.player === 'villain' ? 'Opponent' : 'Player';
            const amountText = action.amount ? ` $${action.amount}` : '';
            
            let feedback = `${playerText} ${action.text}${amountText}. `;
            
            // Add context based on game state
            if (gameState.potSize) {
                feedback += `Pot is now $${gameState.potSize}. `;
            }
            
            // Add street context
            if (gameState.currentStreet !== 'waiting') {
                feedback += `Still on ${gameState.currentStreet}. `;
            }
            
            // Add position context if available
            if (gameState.position) {
                const positionText = gameState.position === 'small_blind' ? 'small blind' : 'big blind';
                feedback += `You're ${positionText}. `;
            }
            
            return feedback;
        }
        
        return '';
    }



    /**
     * Handle the take picture command
     * @param session - The app session instance
     */
    private async processPhoto(session: AppSession, base64Photo: string): Promise<void> {
        // Shutter sound
        try {
            const result = await session.audio.playAudio({
              audioUrl: "https://github.com/Mentra-Community/MentraOS/raw/refs/heads/main/augmentos_asg_client/app/src/main/assets/camera_sound.mp3"
            });
        
            this.pokerAudioService.logAudioResult(result, "Camera sound played successfully", "Camera sound playback failed", session.logger);
        } catch (error) {
            session.logger.error(`Exception during camera sound playback: ${error}`);
        }

        // Get current game state for context-aware analysis
        const currentGameState = this.pokerGameManager.getGameState(session.userId);
        
        // Send to Gemini Live API for analysis with game state context
        const analysis = await this.pokerAnalysisService.analyzeWithGemini(base64Photo, currentGameState);
        session.logger.info(`Gemini API response: ${analysis}`);
        
        // Parse the JSON response and update the webview with analysis
        try {
            const pokerAnalysis = JSON.parse(analysis);
            
            // Update the cached photo with analysis
            this.pokerGameManager.updatePhotoAnalysis(session.userId, pokerAnalysis);
            
            // Update game state based on detected cards and position
            const previousStreet = this.pokerGameManager.updateGameStateFromAnalysis(session.userId, pokerAnalysis);
            // Ensure turn is recalculated after state update
            this.pokerGameManager.updateTurn(session.userId);
            
            // Get current game state for logging
            const gameState = this.pokerGameManager.getGameState(session.userId);
            session.logger.info(`Current street: ${gameState.currentStreet}, Hole cards: ${pokerAnalysis.hole_cards.length}, Community cards: ${pokerAnalysis.community_cards.length}`);
            
            // Generate and speak the audio text
            const audioText = this.pokerAudioService.generateAudioText(pokerAnalysis);
            session.logger.info(`Audio result: ${audioText}`);
            this.lastGeminiAdvice = audioText.trim(); // Store the last Gemini advice
            // Store as lastRecommendation in the game state
            (gameState as any).lastRecommendation = audioText.trim();
            const audioResult = await session.audio.speak(audioText);
            this.pokerAudioService.logAudioResult(audioResult, "Recommendation audio played successfully", "Failed to play recommendation audio", session.logger);
            
        } catch (parseError) {
            session.logger.error("Failed to parse Gemini JSON response:", parseError);
            session.logger.error("Raw response was:", analysis);
        }
    }



    /**
     * Set up webview routes for photo display functionality
     */
    private setupWebviewRoutes(): void {
        const app = this.getExpressApp();

        // API endpoint to get the latest photo for the authenticated user
        app.get('/api/latest-photo', (req: any, res: any) => {
            const userId = (req as AuthenticatedRequest).authUserId;

            if (!userId) {
                res.status(401).json({ error: 'Not authenticated' });
                return;
            }

            const photo = this.pokerGameManager.getLatestPhoto(userId);
            if (!photo) {
                res.status(404).json({ error: 'No photo available' });
                return;
            }

            res.json({
                requestId: photo.requestId,
                timestamp: photo.timestamp.getTime(),
                hasPhoto: true,
                analysis: photo.analysis
            });
        });

        // API endpoint to get photo data
        app.get('/api/photo/:requestId', (req: any, res: any) => {
            const userId = (req as AuthenticatedRequest).authUserId;
            const requestId = req.params.requestId;

            if (!userId) {
                res.status(401).json({ error: 'Not authenticated' });
                return;
            }

            const photo = this.pokerGameManager.getPhotoByRequestId(userId, requestId);
            if (!photo) {
                res.status(404).json({ error: 'Photo not found' });
                return;
            }

            res.set({
                'Content-Type': photo.mimeType,
                'Cache-Control': 'no-cache'
            });
            res.send(photo.buffer);
        });

        // API endpoint to get current game state
        app.get('/api/game-state', (req: any, res: any) => {
            const userId = (req as AuthenticatedRequest).authUserId;

            if (!userId) {
                res.status(401).json({ error: 'Not authenticated' });
                return;
            }

            const gameState = this.pokerGameManager.getGameState(userId);
            res.json({
                currentStreet: gameState.currentStreet,
                holeCards: gameState.holeCards,
                communityCards: gameState.communityCards,
                potSize: gameState.potSize,
                position: gameState.position,
                lastAction: gameState.lastAction,
                timestamp: gameState.timestamp.getTime(),
                heroActions: gameState.heroActions,
                villainActions: gameState.villainActions,
                streetActions: gameState.streetActions,
                lastPhotoTimestamp: gameState.lastPhotoTimestamp.getTime(),
                isHeroTurn: gameState.isHeroTurn,
                confidence: gameState.confidence,
                lastRecommendation: (gameState as any).lastRecommendation || null
            });
        });

        // API endpoint to get action history
        app.get('/api/action-history', (req: any, res: any) => {
            const userId = (req as AuthenticatedRequest).authUserId;

            if (!userId) {
                res.status(401).json({ error: 'Not authenticated' });
                return;
            }

            const actions = this.pokerGameManager.getCurrentHandActions(userId);
            res.json(actions);
        });

        // API endpoint to clear the game state for the authenticated user (debug)
        app.post('/api/clear-game-state', (req: any, res: any) => {
            const userId = (req as AuthenticatedRequest).authUserId;
            if (!userId) {
                res.status(401).json({ error: 'Not authenticated' });
                return;
            }
            this.pokerGameManager.resetGameState(userId);
            res.json({ success: true });
        });

        // API endpoint to manually add an action
        app.post('/api/manual-action', (req: any, res: any) => {
            const userId = (req as AuthenticatedRequest).authUserId;
            if (!userId) {
                res.status(401).json({ error: 'Not authenticated' });
                return;
            }

            const { action, player } = req.body;
            if (!action || !player) {
                res.status(400).json({ error: 'Action and player are required' });
                return;
            }

            // Helper to extract amount from action text (supports numbers and number words)
            function wordsToNumber(words: string): number | undefined {
                const smallNumbers: { [key: string]: number } = {
                    zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5,
                    six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
                    thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17,
                    eighteen: 18, nineteen: 19
                };
                const tens: { [key: string]: number } = {
                    twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60,
                    seventy: 70, eighty: 80, ninety: 90
                };
                const scales: { [key: string]: number } = {
                    hundred: 100, thousand: 1000
                };
                let result = 0;
                let current = 0;
                let tokens = words.replace(/-/g, ' ').split(/\s+/);
                for (let token of tokens) {
                    if (smallNumbers[token] !== undefined) {
                        current += smallNumbers[token];
                    } else if (tens[token] !== undefined) {
                        current += tens[token];
                    } else if (scales[token] !== undefined) {
                        if (current === 0) current = 1;
                        current *= scales[token];
                        if (scales[token] > 100) {
                            result += current;
                            current = 0;
                        }
                    } else if (token === "and") {
                        continue;
                    } else {
                        return undefined;
                    }
                }
                return result + current || undefined;
            }

            let amount: number | undefined = undefined;
            const lower = action.toLowerCase();
            // Match 'raise 10', 'raise to 10', 'raise to ten', etc.
            const betRaiseMatch = /\b(bet|betting|raise|raised)\s+(?:to\s+)?([\w-]+(?:\s[\w-]+)*)\b/.exec(lower);
            if (betRaiseMatch && betRaiseMatch[2]) {
                if (/^\d+$/.test(betRaiseMatch[2])) {
                    amount = parseInt(betRaiseMatch[2]);
                } else {
                    amount = wordsToNumber(betRaiseMatch[2]);
                }
            }

            // Create a manual action
            const manualAction: PokerAction = {
                text: action,
                type: 'betting',
                player: player as 'hero' | 'villain',
                timestamp: new Date(),
                confidence: 1.0, // Manual actions have full confidence
                ...(amount !== undefined ? { amount } : {})
            };

            // Add the action to the game state
            this.pokerGameManager.addAction(userId, manualAction);
            
            this.logger.info(`📝 Manual action added for user ${userId}: ${action} (${player})`);
            res.json({ success: true, action: manualAction });
        });

        // Main webview route - displays the poker photo viewer interface
        app.get('/webview', async (req: any, res: any) => {
            const userId = (req as AuthenticatedRequest).authUserId;

            if (!userId) {
                res.status(401).send(`
                    <html>
                        <head><title>Poker Photo Viewer - Not Authenticated</title></head>
                        <body style="font-family: Arial, sans-serif; text-align: center; padding: 50px;">
                            <h1>Please open this page from the MentraOS app</h1>
                        </body>
                    </html>
                `);
                return;
            }

            const templatePath = path.join(process.cwd(), 'views', 'poker-viewer.ejs');
            const html = await ejs.renderFile(templatePath, {});
            res.send(html);
        });
    }
}

// Create and start the app server
const server = new PokerApp();

server.start().catch(err => {
    console.error("Failed to start server:", err);
});
