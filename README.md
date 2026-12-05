# BiteWise

BiteWise is a meal-planning and recipe discovery application designed to help users decide what to eat, organize meals, reduce food waste, and make cooking easier. The application provides personalized meal discovery, pantry management, guided cooking, and meal-planning tools.

## Features

- **Recipe Discovery:** Browse recipes and find meal ideas.
- **This or That:** Compare recipe options through interactive choices.
- **QuickStock:** Keep track of ingredients available in your kitchen.
- **Meal Planner:** Plan meals for the week, including cooking, leftovers, takeout, and no-cook meals.
- **Guided Cooking:** Follow step-by-step cooking instructions with read-aloud support.
- **Favorites and Reviews:** Save favorite recipes and submit ratings and reviews.
- **Video Tutorials:** Access recipe-related video tutorials through the mobile application.

## Technology Stack

- Frontend: React Native and Expo
- Backend and Database: Supabase and PostgreSQL
- Languages: TypeScript and JavaScript
- Recipe Data: USDA MyPlate recipe dataset

## Getting Started

### Requirements

- Node.js and npm
- Git
- Expo Go on a mobile device
- Supabase project credentials

### Installation

1. Clone the repository:

   ```bash
   git clone https://github.com/indyacourtney-dev/BiteWise.git
   ```

2. Navigate to the frontend directory:

   ```bash
   cd BiteWise/frontend
   ```

3. Install dependencies:

   ```bash
   npm install
   ```

4. Configure your environment variables using the Supabase project URL and public anon key. Add them to a `.env` file using the variable names expected by the frontend configuration.

5. Start the application:

   ```bash
   npx expo start
   ```

6. Open Expo Go on your mobile device and scan the QR code displayed in the terminal.

## Running the Application

Keep the Expo development server running while using the application. If the connection does not work on your network, try:

```bash
npx expo start --tunnel
```

## Project Structure

```text
BiteWise/
├── frontend/       # React Native / Expo application
├── README.md       # Project documentation
└── ...
```

Additional database migrations, backend configuration, and supporting files are maintained in the repository where applicable.

## Security

- Do not commit `.env` files.
- Do not upload passwords, private API keys, or Supabase service-role keys.
- Use the appropriate public client credentials for frontend configuration.

## Team

**Team Spiderman**

- Indya Griffin
- Jamaria Miles
- Jeremiah Jenkins
- Vance Swaby

## Repository

[GitHub: BiteWise](https://github.com/indyacourtney-dev/BiteWise)
