#  Poker Assist - MentraOS Application

A poker analysis app for [MentraOS](https://github.com/Mentra-Community/MentraOS) smart glasses that provides real-time hand analysis and strategic recommendations using AI.

Built during the Mentra Live Smart Glasses Hackathon hosted on July 12-13, 2025. 

## Features

- **Photo Analysis**: Capture poker hands and get instant AI analysis of cards and position
- **Voice Commands**: Record actions with natural speech ("I call", "raise 10", "new hand")
- **Game State Tracking**: Automatically track streets, pot size, and whose turn it is
- **Web Dashboard**: Real-time interface at /webview to monitor game state and photos
- **Strategic Advice**: AI-powered recommendations based on hand strength and context

## Quick Start

### Install & Run
```
bun install
bun run dev
```

### Environment Setup
```
export MENTRAOS_API_KEY="your_mentraos_api_key"
export GEMINI_API_KEY="your_gemini_api_key"
```

### Start ngrok tunnel
```
ngrok http --url=your_ngrok_url 3000
```

### Developer Console Setup
In the [Mentra Developer Portal](https://console.mentra.glass/apps), edit your app settings: 
- Add your_ngrok_url to the Server URL field
- Add your_ngrok_url/webview to the Webview URL
- Add the microphone permission to the Required Permissions section

## Usage

### Smart Glasses
- **Take Photos**: Press button to capture poker hands
- **Voice Commands**: Say actions like "I call", "raise 10", "he folds", "new hand"
- **Get Advice**: AI provides spoken recommendations after each photo

### Web Interface
Open the MentraOS mobile app and tap Poker Assist to open the WebView, where you can:
- View captured photos with AI analysis
- Monitor game state and action history
- Manually add/correct actions
- Track pot size and street progression

## Architecture

- **PokerApp**: Main server extending MentraOS AppServer
- **PokerGameManager**: Game state and photo management
- **PokerAnalysisService**: Google Gemini API integration
- **PokerActionService**: Voice command detection
- **PokerAudioService**: Text-to-speech feedback

## Configuration

Set these environment variables:
- MENTRAOS_API_KEY: Your MentraOS API key
- GEMINI_API_KEY: Google Gemini API key
- PACKAGE_NAME: App identifier (default: com.example.pokerassist)
- PORT: Server port (default: 3000)

## Troubleshooting

- **No analysis**: Check Gemini API key and network
- **Actions not detected**: Use clear voice commands with supported phrases
- **Web interface issues**: Verify server is running on correct port
- **Audio problems**: Check MentraOS audio permissions

