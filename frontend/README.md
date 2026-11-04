# STUDS – Frontend Single-Page Application (SPA)

The client-side interface of the **STUDS** educational study portal, built with **React 19**, **Vite 8**, and **Tailwind CSS v4**.

---

## 🚀 Overview

The StuDS frontend delivers a fast, responsive, and secure academic portal for college students and administrators. It features:
- **Mandatory Session Authentication**: Dedicated `/login` and `/register` interfaces with College UID / institutional email support and automatic redirect-back navigation.
- **6-Tier Academic Taxonomies**: Semester-wise subject browsing, syllabus unit drill-down, and chapter exploration.
- **4-in-1 Study Hub**:
  1. **Comprehensive Notes**: Rich textbook-level notes rendered via `react-markdown` and `remark-gfm` with AI Chapter Summaries and downloadable PDF attachments.
  2. **Key Study Resources**: High-yield short notes, important topics, key definitions, and exam revision guides.
  3. **Past Examination Papers (PYQs)**: Cloudinary-backed embedded PDF viewer loaded in a secure browser sandbox.
  4. **Interactive Practice Quizzes**: Randomized 5-question multiple-choice practice attempts with server-side grading and instant explanation reviews.
- **Chapter-Aware AI Doubt Solver**:
  - Live conversational chat interface inside the chapter view.
  - Answers grounded in verified textbook PDF chunks using 768-dimensional vector embeddings.
  - Exact `[Page X]` citation badges with an interactive **"Open Page X in PDF"** deep link jumping straight to the referenced page (`#page=X`).
  - Multi-turn conversation awareness retaining conversational context for follow-up questions.
  - Strict anti-hallucination guardrail alerting students when the textbook lacks sufficient context.
- **Global Command Palette (`Ctrl + K` / `Cmd + K`)**: Debounced multi-tier search engine with live token highlighting and keyboard navigation.
- **Admin Workspace (`/admin`)**: Role-protected dashboard featuring a 6-tier cascading dropdown, document uploader, PDF extractor, and the Safe 10-Stage Learning Resources Studio.
- **Dark & Light Mode**: Seamless theme toggling with persistent preferences.

---

## 🛠 Technology Stack

| Technology | Version | Purpose |
| :--- | :--- | :--- |
| **React 19** | `^19.2.6` | Declarative UI framework with concurrent rendering and modern hook patterns. |
| **Vite** | `^8.0.14` | High-speed frontend build tool with instantaneous Hot Module Replacement (HMR). |
| **Tailwind CSS v4** | `^4.3.0` | Next-generation utility-first CSS engine with unified theme tokens and dark mode. |
| **React Router DOM** | `^7.15.1` | Client-side routing for `/`, `/login`, `/register`, and `/admin`. |
| **Lucide React** | `^1.16.0` | Crisp, modern vector icon suite. |
| **React Markdown** | `^10.1.0` | Sanitized markdown renderer for curriculum notes and AI summaries. |
| **Remark GFM** | `^4.0.1` | GitHub Flavored Markdown support (tables, autolinks, strikethrough). |

---

## 📁 Directory Structure

```
frontend/
├── index.html                      # HTML entry point and viewport setup
├── package.json                    # Dependencies and npm scripts
├── vite.config.js                  # Vite configuration (React & Tailwind v4 plugins)
├── eslint.config.js                # ESLint rules & React hooks configuration
├── vercel.json                     # SPA client-side route rewrites for Vercel
├── public/                         # Static assets (favicons, manifest)
└── src/
    ├── App.jsx                     # Root application, routing, Portal layout & 4-tab viewer
    ├── main.jsx                    # React 19 root mounting point
    ├── index.css                   # Global Tailwind CSS v4 styling & theme configuration
    ├── components/
    │   ├── AdminDashboard.jsx      # Admin Workspace & Learning Resources Studio
    │   ├── CommandSearch.jsx       # Global Ctrl+K command search modal with debounced query
    │   ├── LoginPage.jsx           # Student & Admin sign-in page (Email or College UID)
    │   └── RegisterPage.jsx        # Student self-registration page with UID validation
    └── services/
        └── api.js                  # Centralized fetch client (credentials: 'include')
```

---

## ⚙️ Environment Variables

Create a `.env` (or `.env.production`) file in the `frontend/` directory:

```env
# URL of the backend Express API server
# In development (Vite proxy or direct port):
VITE_API_URL=http://localhost:5001

# In production (e.g. Render, Railway, or VPS):
# VITE_API_URL=https://your-studs-api.onrender.com
```

> **Note:** All client-to-server requests send `credentials: 'include'` to exchange secure, HttpOnly `studs_session` cookies.

---

## 💻 Available Scripts

Inside the `frontend/` directory:

```bash
# Start local development server (http://localhost:5173)
npm run dev

# Run production build (Vite bundle minification)
npm run build

# Preview production build locally
npm run preview

# Run ESLint validation
npm run lint
```

### Production Build Verification
The production build compiles in ~1.4s:
```
dist/index.html                   1.52 kB │ gzip:   0.65 kB
dist/assets/index-Cggwr96R.css   76.82 kB │ gzip:  13.17 kB
dist/assets/index-BCs6BV5l.js   578.38 kB │ gzip: 160.82 kB
✓ built in 1.43s
```
