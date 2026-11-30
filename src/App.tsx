import { useEffect } from 'react'
import { BrowserRouter, Navigate, Outlet, Route, Routes, useLocation } from 'react-router'
import { AuthProvider, Boot } from '@/components/auth-provider'
import { LiveCamera } from '@/components/live-camera'
import { Sheets } from '@/components/sheets'
import { SiteHeader, TabBar } from '@/components/site-header'
import { Toaster } from '@/components/ui/sonner'
import { WatchDock } from '@/components/watch-dock'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ChatPage } from '@/pages/chat'
import { DiaryPage } from '@/pages/diary'
import { ExplorePage } from '@/pages/explore'
import { HomePage } from '@/pages/home'
import { LandingPage } from '@/pages/landing'
import { LandingV1Page } from '@/pages/landing-v1'
import { LandingV2Page } from '@/pages/landing-v2'
import { PosesPage } from '@/pages/poses'
import { ProductPage } from '@/pages/product'
import { ProfilePage } from '@/pages/profile'
import { ShelfPage } from '@/pages/shelf'
import { LeaderboardPage, MascotsPage, ShopPage } from '@/pages/shop'
import { SkinPage } from '@/pages/skin'
import { StudioPage } from '@/pages/studio'
import { AUTH_ON, hadSession, useSession } from '@/lib/auth/session'
import { bindUser, unbindUser } from '@/state/momo'

/** Opens the signed-in user's own memory. */
function SessionSync() {
  const { status, user } = useSession()
  useEffect(() => {
    if (status === 'signed-in' && user) bindUser(user)
    else if (status === 'signed-out') unbindUser()
  }, [status, user?.id]) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}

function Layout() {
  const { pathname } = useLocation()
  const { status, error } = useSession()
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [pathname])
  // With sign-in set up, the landing page is the front door: the app opens after sign-in.
  // While the session starts, a returning user sees the splash, a new visitor the landing page.
  // An error goes to the landing page, which says what is wrong and offers a retry.
  if (AUTH_ON && status === 'loading' && hadSession() && !error) return <Boot />
  if (AUTH_ON && status !== 'signed-in') return pathname === '/' ? <LandingPage /> : status === 'loading' && !error ? <Boot /> : <Navigate to="/" replace />
  return (
    <div className="min-h-svh">
      <SiteHeader />
      <main>
        <Outlet />
      </main>
      {pathname !== '/chat' && <TabBar />}
      {/* On Home, momo says what it is watching out loud. */}
      {pathname !== '/' && pathname !== '/chat' && <WatchDock />}
      <Sheets />
      <LiveCamera />
      {pathname !== '/chat' && pathname !== '/' && (
        <footer className="mx-auto max-w-6xl px-4 pb-24 pt-2 text-xs text-muted-foreground md:py-10">
          mimo · a skincare companion, not medical advice · your memory stays in this browser
        </footer>
      )}
    </div>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <TooltipProvider>
        <SessionSync />
        <BrowserRouter>
          <Routes>
            {/* The story landing page has no app header and no tab bar. */}
            <Route path="landing" element={<LandingPage />} />
            <Route path="landing-v1" element={<LandingV1Page />} />
            <Route path="landing-v2" element={<LandingV2Page />} />
            <Route element={<Layout />}>
              <Route index element={<HomePage />} />
              <Route path="chat" element={<ChatPage />} />
              <Route path="skin" element={<SkinPage />} />
              <Route path="shelf" element={<ShelfPage />} />
              <Route path="diary" element={<DiaryPage />} />
              <Route path="explore" element={<ExplorePage />} />
              <Route path="explore/reviews/:productId" element={<ProductPage />} />
              <Route path="profile" element={<ProfilePage />} />
              <Route path="shop" element={<ShopPage />} />
              <Route path="shop/leaderboard" element={<LeaderboardPage />} />
              <Route path="shop/mascots" element={<MascotsPage />} />
              <Route path="poses" element={<PosesPage />} />
              <Route path="studio" element={<StudioPage />} />
              <Route path="compare" element={<Navigate to="/explore?tab=brands" replace />} />
              <Route path="*" element={<Navigate to="/" replace />} />
            </Route>
          </Routes>
        </BrowserRouter>
        <Toaster position="bottom-right" />
      </TooltipProvider>
    </AuthProvider>
  )
}
