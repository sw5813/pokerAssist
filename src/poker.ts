/**
 * Poker Game Logic Module
 * Contains all poker-related interfaces, state management, and analysis logic
 */

/**
 * Interface representing a stored photo with metadata and analysis
 */
export interface StoredPhoto {
    requestId: string;
    buffer: Buffer;
    timestamp: Date;
    userId: string;
    mimeType: string;
    filename: string;
    size: number;
    analysis?: {
        hole_cards: string[];
        community_cards: string[];
        current_street?: string;
        position?: string;
        recommendation: string;
    };
}

/**
 * Interface representing the current state of a poker game
 */
export interface PokerGameState {
    currentStreet: 'preflop' | 'flop' | 'turn' | 'river' | 'showdown' | 'waiting';
    holeCards: string[];
    communityCards: string[];
    potSize?: number;
    position?: 'small_blind' | 'big_blind';
    lastAction?: string;
    timestamp: Date;
    heroActions: string[]; // Track hero's actions in current hand
    villainActions: string[]; // Track villain's actions in current hand
    confidence: number; // Confidence in current state detection
    streetActions: { [street: string]: string[] }; // Actions per street
    lastPhotoTimestamp: Date; // When last photo was taken
    isHeroTurn?: boolean; // Track whose turn it is
}

/**
 * Poker Game Manager
 * Handles all poker game state management and analysis
 */
export class PokerGameManager {
    private gameStates: Map<string, PokerGameState> = new Map();
    private photos: Map<string, StoredPhoto> = new Map();
    private latestPhotoTimestamp: Map<string, number> = new Map();
    private logger: any;

    constructor(logger?: any) {
        this.logger = logger || console;
    }

    /**
     * Initialize a new game state for a user
     */
        public initializeGameState(userId: string): PokerGameState {
        const gameState: PokerGameState = {
            currentStreet: 'waiting',
            holeCards: [],
            communityCards: [],
            potSize: 4, // 1 for small blind, 3 for big blind
            position: undefined,
            lastAction: undefined,
            timestamp: new Date(),
            heroActions: [],
            villainActions: [],
            confidence: 0,
            streetActions: {
                preflop: [],
                flop: [],
                turn: [],
                river: [],
                showdown: []
            },
            lastPhotoTimestamp: new Date(),
            isHeroTurn: undefined
        };
        // Optionally store blinds for future reference
        (gameState as any).smallBlind = 1;
        (gameState as any).bigBlind = 3;
        
        // Initialize player contributions tracking
        (gameState as any).playerContributionsByStreet = {
            preflop: { hero: 0, villain: 0 },
            flop: { hero: 0, villain: 0 },
            turn: { hero: 0, villain: 0 },
            river: { hero: 0, villain: 0 },
            showdown: { hero: 0, villain: 0 }
        };
        
        this.gameStates.set(userId, gameState);
        return gameState;
    }

    /**
     * Get the current game state for a user, creating one if it doesn't exist
     */
    public getGameState(userId: string): PokerGameState {
        let gameState = this.gameStates.get(userId);
        if (!gameState) {
            gameState = this.initializeGameState(userId);
        }
        return gameState;
    }

    /**
     * Update the game state based on community card count
     */
    public updateGameStateFromCards(userId: string, holeCards: string[], communityCards: string[]): string {
        return this.updateGameStateFromAnalysis(userId, { hole_cards: holeCards, community_cards: communityCards });
    }

    public updateGameStateFromAnalysis(userId: string, analysis: { hole_cards: string[], community_cards: string[], position?: string }): string {
        const gameState = this.getGameState(userId);
        const previousStreet = gameState.currentStreet;
        
        // Update community cards (always update these)
        gameState.communityCards = analysis.community_cards;
        gameState.lastPhotoTimestamp = new Date();
        
        // Update hole cards with preservation logic
        if (analysis.hole_cards.length > 0) {
            // If Gemini detected hole cards, update them
            gameState.holeCards = analysis.hole_cards;
            this.logger.info(`🃏 [PokerGameManager] Updated hole cards: ${analysis.hole_cards.join(', ')} (User: ${userId})`);
        } else if (gameState.holeCards.length === 0) {
            // If no hole cards detected and none previously stored, keep empty
            this.logger.info(`🃏 [PokerGameManager] No hole cards detected and none previously stored (User: ${userId})`);
        } else {
            // If no hole cards detected but we have previous ones, preserve them
            this.logger.info(`🃏 [PokerGameManager] Preserving existing hole cards: ${gameState.holeCards.join(', ')} (User: ${userId})`);
        }
        
        // Update position if detected
        if (analysis.position && analysis.position !== 'unknown') {
            gameState.position = analysis.position as 'small_blind' | 'big_blind';
            
            // Set initial blind contributions when position is first detected
            if (!(gameState as any).blindsSet) {
                const playerContributionsByStreet = (gameState as any).playerContributionsByStreet;
                if (analysis.position === 'small_blind') {
                    playerContributionsByStreet.preflop.hero = 1; // Hero is small blind
                    playerContributionsByStreet.preflop.villain = 3; // Villain is big blind
                } else {
                    playerContributionsByStreet.preflop.hero = 3; // Hero is big blind
                    playerContributionsByStreet.preflop.villain = 1; // Villain is small blind
                }
                (gameState as any).blindsSet = true;
                this.logger.info(`🃏 [PokerGameManager] Set initial blind contributions for ${analysis.position} (User: ${userId})`);
            }
        }
        
        // Calculate confidence based on card detection and position
        let confidence = 0.5; // Base confidence
        
        // Increase confidence for clear card detection
        if (analysis.hole_cards.length > 0) confidence += 0.2;
        if (analysis.community_cards.length > 0) confidence += 0.2;
        
        // Increase confidence for complete hole cards
        if (analysis.hole_cards.length === 2) confidence += 0.1;
        
        // Increase confidence for valid community card counts
        if ([0, 3, 4, 5].includes(analysis.community_cards.length)) confidence += 0.1;
        
        // Increase confidence for position detection
        if (analysis.position && analysis.position !== 'unknown') confidence += 0.1;
        
        gameState.confidence = Math.min(confidence, 1.0);
        
        // Determine street based on community card count
        let newStreet: PokerGameState['currentStreet'] = 'waiting';
        
        if (analysis.community_cards.length === 0 && analysis.hole_cards.length === 2) {
            newStreet = 'preflop';
        } else if (analysis.community_cards.length === 3) {
            newStreet = 'flop';
        } else if (analysis.community_cards.length === 4) {
            newStreet = 'turn';
        } else if (analysis.community_cards.length === 5) {
            newStreet = 'river';
        } else if (analysis.community_cards.length === 5 && analysis.hole_cards.length === 2) {
            newStreet = 'showdown';
        }
        
        // Update street if it changed
        if (newStreet !== previousStreet) {
            gameState.currentStreet = newStreet;
            this.logger.info(`🔄 [PokerGameManager] Street transition: ${previousStreet} → ${newStreet} (User: ${userId})`, {
                userId,
                previousStreet,
                newStreet,
                holeCards: analysis.hole_cards,
                communityCards: analysis.community_cards,
                position: analysis.position
            });
        }
        
        this.gameStates.set(userId, gameState);
        return previousStreet; // Return previous street for transition detection
    }

    /**
     * Reset game state for a new hand
     */
    public resetGameState(userId: string): void {
        this.gameStates.delete(userId);
        const gameState = this.initializeGameState(userId);
        // Clear all streetActions arrays
        Object.keys(gameState.streetActions).forEach(street => {
            gameState.streetActions[street] = [];
        });
        
        // Clear the cached photo analysis for this user
        const cachedPhoto = this.photos.get(userId);
        if (cachedPhoto) {
            cachedPhoto.analysis = undefined;
            this.logger.info(`🔄 [PokerGameManager] Cleared photo analysis for new hand (User: ${userId})`);
        }
        
        this.logger.info(`🔄 [PokerGameManager] New hand started (User: ${userId})`);
    }

    /**
     * Cache a photo for display (without analysis)
     */
    public cachePhoto(photo: any, userId: string): void {
        const cachedPhoto: StoredPhoto = {
            requestId: photo.requestId,
            buffer: photo.buffer,
            timestamp: photo.timestamp,
            userId: userId,
            mimeType: photo.mimeType,
            filename: photo.filename,
            size: photo.size,
            analysis: undefined
        };

        // Cache the photo for display
        this.photos.set(userId, cachedPhoto);
        // Update the latest photo timestamp
        this.latestPhotoTimestamp.set(userId, cachedPhoto.timestamp.getTime());
    }

    /**
     * Update the analysis for an existing cached photo
     */
    public updatePhotoAnalysis(userId: string, analysis: any): void {
        const cachedPhoto = this.photos.get(userId);
        if (cachedPhoto) {
            cachedPhoto.analysis = analysis;
        }
    }

    /**
     * Get the latest photo for a user
     */
    public getLatestPhoto(userId: string): StoredPhoto | undefined {
        return this.photos.get(userId);
    }

    /**
     * Get photo by request ID
     */
    public getPhotoByRequestId(userId: string, requestId: string): StoredPhoto | undefined {
        const photo = this.photos.get(userId);
        if (photo && photo.requestId === requestId) {
            return photo;
        }
        return undefined;
    }

    /**
     * Get all game states (for debugging/testing)
     */
    public getAllGameStates(): Map<string, PokerGameState> {
        return this.gameStates;
    }

    /**
     * Get all photos (for debugging/testing)
     */
    public getAllPhotos(): Map<string, StoredPhoto> {
        return this.photos;
    }

    /**
     * Add action to game state
     */
    public addAction(userId: string, action: PokerAction): void {
        const gameState = this.getGameState(userId);
        // Prevent actions if the game hasn't started
        if ((gameState.currentStreet as string) === 'waiting') {
            this.logger.info(`⏸️ Ignored action while game is waiting: ${action.text}`);
            return;
        }
        // Additional safety check: if the action text is very long, it's likely not a real action
        if (action.text.length > 40) {
            this.logger.info(`🛑 Ignored action because it is too long to be a real action: ${action.text}`);
            return;
        }

        // Track last bet/raise amount for the current street
        if (!(gameState as any).lastBetAmountByStreet) {
            (gameState as any).lastBetAmountByStreet = {};
        }
        const lastBetAmountByStreet = (gameState as any).lastBetAmountByStreet;
        
        // Track player contributions for the current street
        if (!(gameState as any).playerContributionsByStreet) {
            (gameState as any).playerContributionsByStreet = {};
        }
        const playerContributionsByStreet = (gameState as any).playerContributionsByStreet;
        
        // Initialize contributions for current street if not exists
        if (!playerContributionsByStreet[gameState.currentStreet]) {
            playerContributionsByStreet[gameState.currentStreet] = { hero: 0, villain: 0 };
        }
        // Assign player for betting actions based on turn logic
        if (action.type === 'betting') {
            this.updateTurn(userId); // Ensure isHeroTurn is up to date
            if (gameState.isHeroTurn === true) {
                action.player = 'hero';
                gameState.heroActions.push(action.text);
            } else if (gameState.isHeroTurn === false) {
                action.player = 'villain';
                gameState.villainActions.push(action.text);
            } else {
                // Fallback: assign to hero
                action.player = 'hero';
                gameState.heroActions.push(action.text);
            }
        } else {
            // For non-betting actions, use voice cues or default to hero
            if (action.player === 'hero') {
                gameState.heroActions.push(action.text);
            } else if (action.player === 'villain') {
                gameState.villainActions.push(action.text);
            } else {
                gameState.heroActions.push(action.text);
                action.player = 'hero';
            }
        }
        
        // Check for duplicate actions from the same player (after player assignment)
        const playerActions = action.player === 'hero' ? gameState.heroActions : gameState.villainActions;
        const actionCount = playerActions.filter(a => a === action.text).length;
        if (actionCount > 1) {
            // Remove the duplicate we just added
            if (action.player === 'hero') {
                gameState.heroActions.pop();
            } else {
                gameState.villainActions.pop();
            }
            this.logger.info(`🔄 Duplicate action from same player ignored for user ${userId}: ${action.text} (${action.player})`);
            return;
        }
        // Add to current street actions
        if (gameState.currentStreet !== 'waiting') {
            gameState.streetActions[gameState.currentStreet].push(action.text);
        }
        gameState.lastAction = action.text;
        gameState.timestamp = new Date();
        // Handle special action types
        if (action.type === 'game_state' && action.text.includes('new hand')) {
            this.resetGameState(userId);
            this.logger.info(`🔄 New hand command detected for user ${userId}`);
        }
        // Update pot size for betting actions
        if (action.type === 'betting') {
            const currentContributions = playerContributionsByStreet[gameState.currentStreet];
            const playerKey = action.player === 'hero' ? 'hero' : 'villain';
            
            // If this is a bet/raise/raised with amount, update lastBetAmountByStreet
            if (/\b(bet|betting|raise|raised)\b/.test(action.text) && action.amount) {
                lastBetAmountByStreet[gameState.currentStreet] = action.amount;
                if (!gameState.potSize) gameState.potSize = 0;
                gameState.potSize += action.amount;
                // Update player contribution
                currentContributions[playerKey] += action.amount;
            } else if (/\bcall\b/.test(action.text)) {
                // For call, calculate the amount needed to call
                let callAmount = action.amount;
                if (!callAmount) {
                    // If no explicit amount, calculate based on the last bet/raise and current contributions
                    const lastBetAmount = lastBetAmountByStreet[gameState.currentStreet];
                    if (lastBetAmount) {
                        const currentPlayerContribution = currentContributions[playerKey];
                        const amountToCall = lastBetAmount - currentPlayerContribution;
                        callAmount = Math.max(0, amountToCall);
                    }
                }
                if (callAmount && callAmount > 0) {
                    if (!gameState.potSize) gameState.potSize = 0;
                    gameState.potSize += callAmount;
                    // Update player contribution
                    currentContributions[playerKey] += callAmount;
                }
            } else if (action.amount) {
                // Fallback: add amount if present
                if (!gameState.potSize) gameState.potSize = 0;
                gameState.potSize += action.amount;
                // Update player contribution
                currentContributions[playerKey] += action.amount;
            }
        }
        // Update turn after action
        this.updateTurn(userId);
        this.logger.info(`📝 Action recorded for user ${userId}: ${action.text} (${action.player || 'unknown'}) on ${gameState.currentStreet}`);
    }

    /**
     * Get all actions for current hand
     */
    public getCurrentHandActions(userId: string): { hero: string[], villain: string[], streetActions: { [street: string]: string[] } } {
        const gameState = this.getGameState(userId);
        return {
            hero: gameState.heroActions,
            villain: gameState.villainActions,
            streetActions: gameState.streetActions
        };
    }

    /**
     * Clear actions for a specific street (useful for corrections)
     */
    public clearStreetActions(userId: string, street: keyof PokerGameState['streetActions']): void {
        const gameState = this.getGameState(userId);
        gameState.streetActions[street] = [];
        this.logger.info(`🗑️ Cleared actions for ${street} street for user ${userId}`);
    }

    /**
     * Determine whose turn it is based on position, street, and action count
     */
    public updateTurn(userId: string): void {
        const gameState = this.getGameState(userId);
        const street = gameState.currentStreet;
        const position = gameState.position;
        if (!position || street === 'waiting' || street === 'showdown') {
            gameState.isHeroTurn = undefined;
            return;
        }
        // Count actions on this street
        const actions = gameState.streetActions[street] || [];
        const actionCount = actions.length;
        // Preflop: SB acts first, BB acts second
        // Postflop: BB acts first, SB acts second
        let heroIsSB = position === 'small_blind';
        let heroIsBB = position === 'big_blind';
        let isHeroTurn: boolean | undefined = undefined;
        this.logger.info(`[updateTurn] street=${street}, position=${position}, actionCount=${actionCount}, heroIsSB=${heroIsSB}, heroIsBB=${heroIsBB}`);
        
        if (street === 'preflop') {
            // Check if preflop action is complete
            const lastAction = actions[actions.length - 1];
            const hasRaise = actions.some(action => /\b(raise|raised)\b/i.test(action));
            
            if (actionCount === 0) {
                // No actions yet - small blind acts first
                isHeroTurn = heroIsSB;
            } else if (actionCount === 1) {
                // One action - big blind acts second
                isHeroTurn = heroIsBB;
            } else if (actionCount === 2 && /\bcall\b/i.test(lastAction) && !hasRaise) {
                // Small blind called big blind - big blind can check or raise
                isHeroTurn = heroIsBB;
            } else if (actionCount >= 3 && !hasRaise && /\b(check|fold)\b/i.test(lastAction)) {
                // Preflop action is complete - no one's turn until next street
                isHeroTurn = undefined;
                this.logger.info(`[updateTurn] Preflop action complete - waiting for next street`);
            } else {
                // Continue action: alternate between players
                if (actionCount % 2 === 0) {
                    isHeroTurn = heroIsSB;  // Even counts (0, 2, 4...) = small blind's turn
                } else {
                    isHeroTurn = heroIsBB;  // Odd counts (1, 3, 5...) = big blind's turn
                }
            }
        } else if (['flop', 'turn', 'river'].includes(street)) {
            // Postflop: BB acts first (actionCount 0), then SB (actionCount 1), then BB (actionCount 2), etc.
            if (actionCount % 2 === 0) {
                isHeroTurn = heroIsBB;  // Even counts (0, 2, 4...) = big blind's turn
            } else {
                isHeroTurn = heroIsSB;  // Odd counts (1, 3, 5...) = small blind's turn
            }
        }
        gameState.isHeroTurn = isHeroTurn;
    }
}

/**
 * Poker Analysis Service
 * Handles Gemini API integration for poker hand analysis
 */
export class PokerAnalysisService {
    private geminiApiKey: string;

    constructor(geminiApiKey: string) {
        this.geminiApiKey = geminiApiKey;
    }

    /**
     * Send photo to Gemini Live API for analysis
     * @param base64Photo - Base64 encoded photo
     * @param gameState - Current game state for context-aware recommendations
     * @returns Promise<string> - Analysis result from Gemini
     */
    public async analyzeWithGemini(base64Photo: string, gameState?: PokerGameState): Promise<string> {
        try {
            // Build context string from game state
            let contextString = "";
            if (gameState) {
                contextString = `\n\nCURRENT GAME CONTEXT:\n`;
                contextString += `- Current Street: ${gameState.currentStreet}\n`;
                contextString += `- Position: ${gameState.position || 'unknown'}\n`;
                
                // Add hole cards to context (important for post-flop analysis)
                if (gameState.holeCards.length > 0) {
                    contextString += `- Your Hole Cards: ${gameState.holeCards.join(', ')}\n`;
                }
                
                if (gameState.potSize) contextString += `- Pot Size: $${gameState.potSize}\n`;
                if (gameState.lastAction) contextString += `- Last Action: ${gameState.lastAction}\n`;
                
                // Add action history by street
                if (Object.values(gameState.streetActions).some(actions => actions.length > 0)) {
                    contextString += `- Action History:\n`;
                    Object.entries(gameState.streetActions).forEach(([street, actions]) => {
                        if (actions.length > 0) {
                            contextString += `  ${street}: ${actions.join(', ')}\n`;
                        }
                    });
                }
                
                // Add hero and villain actions
                if (gameState.heroActions.length > 0) {
                    contextString += `- Your Actions: ${gameState.heroActions.join(', ')}\n`;
                }
                if (gameState.villainActions.length > 0) {
                    contextString += `- Opponent Actions: ${gameState.villainActions.join(', ')}\n`;
                }
            }

            const customPrompt = `You are a professional poker player analyzing a heads-up poker hand. Look at this image and identify:

1. The hole cards (your two cards) - identify the rank and suit of each card if visible in the image. If not visible but provided in the context, use those from the context.
2. Any community cards visible on the table (flop, turn, river)
3. The current street of the game based on the number of community cards visible
4. The dealer button position to determine if you are small blind or big blind

Based on what you see AND the current game context provided, provide a professional poker recommendation for how to act (fold, call, raise, or check) with a brief explanation of why. Consider:
- Your position (small blind vs big blind)
- The pot size and betting history
- Previous actions in the hand
- The strength of your hand relative to the board
- Your opponent's likely range based on their actions
- Stack sizes and implied odds

IMPORTANT: The recommendation must be exactly ONE sentence that includes both the action and the reason.

Examples:
- For hole cards: ["Ace of Spades", "King of Hearts"] (from image or context)
- For community cards: ["Queen of Diamonds", "Jack of Clubs", "10 of Hearts"] (or empty array if none)
- For current_street: "preflop" (no community cards), "flop" (3 community cards), "turn" (4 community cards), "river" (5 community cards), "showdown" (all cards visible)
- For position: "small_blind" (if dealer button is in front of you) or "big_blind" (if dealer button is in front of opponent) or "unknown" (if dealer button not visible)
- For recommendation: "You should raise because you have a strong Ace-King suited hand with good drawing potential."

If you cannot clearly see the cards or the image is not of a poker hand, set hole_cards and community_cards to empty arrays, current_street to "waiting", position to "unknown", and set recommendation to "Unable to identify poker cards clearly. Please ensure the cards are visible and well-lit."${contextString}`;

            const response = await fetch(
                `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-pro:generateContent?key=${this.geminiApiKey}`,
                {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/json'
                    },
                    body: JSON.stringify({
                        contents: [{
                            parts: [
                                {
                                    text: customPrompt
                                },
                                {
                                    inline_data: {
                                        mime_type: "image/jpeg",
                                        data: base64Photo
                                    }
                                }
                            ]
                        }],
                        generationConfig: {
                            responseMimeType: "application/json",
                            responseSchema: {
                                type: "OBJECT",
                                properties: {
                                    hole_cards: {
                                        type: "ARRAY",
                                        items: { type: "STRING" }
                                    },
                                    community_cards: {
                                        type: "ARRAY",
                                        items: { type: "STRING" }
                                    },
                                    current_street: { 
                                        type: "STRING",
                                        enum: ["preflop", "flop", "turn", "river", "showdown", "waiting"]
                                    },
                                    position: {
                                        type: "STRING",
                                        enum: ["small_blind", "big_blind", "unknown"]
                                    },
                                    recommendation: { type: "STRING" }
                                },
                                propertyOrdering: ["hole_cards", "community_cards", "current_street", "position", "recommendation"]
                            }
                        }
                    })
                }
            );

            if (!response.ok) {
                throw new Error(`HTTP error! status: ${response.status}`);
            }

            const data = await response.json();
            const analysis = data.candidates?.[0]?.content?.parts?.[0]?.text;
            return analysis || "No analysis available";
            
        } catch (error) {
            console.error("Error calling Gemini API:", error);
            return "Error analyzing image with Gemini API";
        }
    }
}

/**
 * Poker Audio Service
 * Handles audio feedback for poker actions
 */
export class PokerAudioService {
    /**
     * Log audio operation result with consistent formatting
     */
    public logAudioResult(result: any, successMessage: string, errorPrefix: string, logger: any): void {
        if (result.success) {
            logger.info(`✅ ${successMessage}`);
        } else {
            logger.error(`❌ ${errorPrefix}: ${result.error}`);
        }
    }

    /**
     * Generate audio text for poker analysis
     */
    public generateAudioText(pokerAnalysis: any): string {
        const holeCardsText = pokerAnalysis.hole_cards.join(', ');

        if (pokerAnalysis.community_cards.length > 0) {
            const communityCardsText = pokerAnalysis.community_cards.join(', ');
            return `Hole Cards: ${holeCardsText}. Community Cards: ${communityCardsText}. ${pokerAnalysis.recommendation}`;
        } else {
            return `Hole Cards: ${holeCardsText}. ${pokerAnalysis.recommendation}`;
        }
    }
}

/**
 * Poker Action Service - Handles detection and tracking of poker actions from voice input
 */
export class PokerActionService {
    private logger: any;

    constructor(logger: any) {
        this.logger = logger;
    }

    /**
     * Detect poker actions from transcribed text
     */
    detectActions(transcription: string): PokerAction[] {
        const actions: PokerAction[] = [];
        const text = transcription.toLowerCase().trim();

        // If the transcription is long (over 15 characters), it's likely a recommendation, not an action
        if (text.length > 15) {
            this.logger.info(`🛑 Skipping action detection for long transcription (${text.length} chars): "${text}"`);
            return actions;
        }

        // Helper to convert number words to digits (supports up to thousands)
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
                    // Not a number word
                    return undefined;
                }
            }
            return result + current || undefined;
        }

        // Action patterns to detect
        const actionPatterns = [
            // Betting actions: match "raise 10", "raise to 10", "raise to ten", "raise to twenty-one", "raised to 10", etc.
            { 
                pattern: /\b(bet|betting|raise|raised)\s+(?:to\s+)?([\w-]+(?:\s[\w-]+)*)\b/g, 
                type: 'betting' as const 
            },
            { pattern: /\b(call|check|fold)\b/g, type: 'betting' as const },
            { pattern: /\b(all\s+in|allin)\b/g, type: 'betting' as const },
            // Game state actions - only "new hand", not "deal"
            { pattern: /\b(new\s+hand)\b/g, type: 'game_state' as const },
            // Analysis requests
            { pattern: /\b(analyze|analysis|recommendation)\b/g, type: 'analysis' as const }
        ];

        // Detect actions based on patterns
        actionPatterns.forEach(({ pattern, type }) => {
            let match;
            while ((match = pattern.exec(text)) !== null) {
                let actionText = match[0];
                let amount: number | undefined;

                // Extract amount for betting actions
                if (type === 'betting' && match[2]) {
                    if (/^\d+$/.test(match[2])) {
                        amount = parseInt(match[2]);
                    } else {
                        amount = wordsToNumber(match[2]);
                    }
                    actionText = `${match[1]} ${amount !== undefined ? amount : match[2]}`;
                }

                // Determine player identification BEFORE creating action
                let player: 'hero' | 'villain' | undefined;
                if (this.isHeroAction(text)) {
                    player = 'hero';
                } else if (this.isVillainAction(text)) {
                    player = 'villain';
                }

                actions.push({
                    text: actionText,
                    type,
                    amount,
                    player,
                    timestamp: new Date(),
                    confidence: this.calculateConfidence(text, actionText)
                });
            }
        });

        return actions;
    }

    /**
     * Determine if the action is from the hero (player)
     */
    private isHeroAction(text: string): boolean {
        const heroIndicators = [
            /\b(i\s+|me\s+|my\s+|hero\s+|player\s+)/,
            /\b(call|check|fold|bet|raise)\s+(i\s+|me\s+|my\s+)/,
            /\b(i\s+|me\s+|my\s+)\s+(call|check|fold|bet|raise)/,
            /\b(i\s+call|i\s+check|i\s+fold|i\s+bet|i\s+raise)/,
            /\b(call|check|fold|bet|raise)\s+me/
        ];

        return heroIndicators.some(pattern => pattern.test(text));
    }

    /**
     * Determine if the action is from the villain (opponent)
     */
    private isVillainAction(text: string): boolean {
        const villainIndicators = [
            /\b(he\s+|she\s+|they\s+|opponent\s+|villain\s+|other\s+player\s+|dealer\s+)/,
            /\b(call|check|fold|bet|raise)\s+(he\s+|she\s+|they\s+|opponent\s+|dealer\s+)/,
            /\b(he\s+|she\s+|they\s+|opponent\s+|dealer\s+)\s+(call|check|fold|bet|raise)/,
            /\b(he\s+call|he\s+check|he\s+fold|he\s+bet|he\s+raise)/,
            /\b(she\s+call|she\s+check|she\s+fold|she\s+bet|she\s+raise)/,
            /\b(opponent\s+call|opponent\s+check|opponent\s+fold|opponent\s+bet|opponent\s+raise)/
        ];

        return villainIndicators.some(pattern => pattern.test(text));
    }

    /**
     * Calculate confidence score for action detection
     */
    private calculateConfidence(text: string, actionText: string): number {
        // Base confidence on how clear the action is
        let confidence = 0.5; // Lower base confidence

        // Increase confidence for clear, direct actions
        if (text.includes(actionText)) {
            confidence += 0.2;
        }

        // Increase confidence for betting actions with amounts
        if (/\d+/.test(actionText)) {
            confidence += 0.1;
        }

        // Increase confidence for clear player identification
        if (this.isHeroAction(text) || this.isVillainAction(text)) {
            confidence += 0.2;
        }

        // Decrease confidence for ambiguous phrases
        if (text.includes('maybe') || text.includes('think') || text.includes('probably') || text.includes('might')) {
            confidence -= 0.3;
        }

        // Decrease confidence for very short or unclear text
        if (text.length < 3) {
            confidence -= 0.2;
        }

        // Decrease confidence if action appears in a longer sentence without clear context
        if (text.length > 20 && !text.includes('i ') && !text.includes('he ') && !text.includes('she ') && !text.includes('opponent ')) {
            confidence -= 0.1;
        }

        return Math.min(Math.max(confidence, 0.1), 1.0);
    }

    /**
     * Log detected actions
     */
    logActions(actions: PokerAction[], transcription: string): void {
        if (actions.length > 0) {
            this.logger.info(`🎤 Detected ${actions.length} action(s) from: "${transcription}"`);
            actions.forEach(action => {
                const playerText = action.player ? ` (${action.player})` : '';
                const amountText = action.amount ? ` $${action.amount}` : '';
                this.logger.info(`  → ${action.text}${amountText}${playerText} [${action.type}] - Confidence: ${(action.confidence * 100).toFixed(0)}%`);
            });
        }
    }
}

/**
 * Poker Action interface
 */
export interface PokerAction {
    text: string;
    type: 'betting' | 'game_state' | 'analysis';
    amount?: number;
    player?: 'hero' | 'villain';
    timestamp: Date;
    confidence: number;
}
