import React, { useState, useEffect } from 'react';
import { Navbar } from './components/Navbar';
import { Hero } from './components/Hero';
import { ShopByOccasion } from './components/ShopByOccasion';
import { TemplateSlider } from './components/TemplateSlider';
import { HowItWorks } from './components/HowItWorks';
import { WhyVishLink } from './components/WhyVishLink';
import { TestimonialsSlider } from './components/TestimonialsSlider';
import { FeedbackSection } from './components/FeedbackSection';
import { InstagramBanner } from './components/InstagramBanner';
import { Footer } from './components/Footer';
import { AuthModal } from './components/AuthModal';
import { SeoHead } from './components/SeoHead';
import { SeoFaqSection } from './components/SeoFaqSection';
import { PwaInstallPrompt } from './components/PwaInstallPrompt';
import { getCategorySeo } from './data/seoPages';


// Pages
import { CustomizePage } from './pages/CustomizePage';
import { ProfilePage } from './pages/ProfilePage';
import { AboutPage } from './pages/AboutPage';
import { ContactPage } from './pages/ContactPage';
import { TermsPage } from './pages/TermsPage';
import { FaqsPage } from './pages/FaqsPage';
import { ValidityPage } from './pages/ValidityPage';
import { AiChatPage } from './pages/AiChatPage';
import { AllTemplatesPage } from './pages/AllTemplatesPage';
import { AdminPage } from './pages/AdminPage';

import { TEMPLATES } from './data/mockData';
import { TemplateItem, PurchasedOrder } from './types';
import { safeGetItem, safeSetItem, safeRemoveItem, safeParseJsonResponse } from './utils/safeStorage';

export type PageType =
  | 'home'
  | 'customize'
  | 'profile'
  | 'admin'
  | 'about'
  | 'contact'
  | 'terms'
  | 'faqs'
  | 'validity'
  | 'ai-chat'
  | 'all-templates';

export default function App() {
  const [currentPage, setCurrentPage] = useState<PageType>('home');
  const [selectedOccasion, setSelectedOccasion] = useState<string | null>(null);
  const [selectedTemplateForCustomize, setSelectedTemplateForCustomize] = useState<TemplateItem | null>(null);
  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [currentUser, setCurrentUser] = useState<any>(null);
  const [templates, setTemplates] = useState<TemplateItem[]>(TEMPLATES);
  const [chatInitialMode, setChatInitialMode] = useState<'bot' | 'admin'>('admin');

  const [purchasedOrders, setPurchasedOrders] = useState<PurchasedOrder[]>([
    {
      id: 'VL-892410',
      wishingSlug: 'priya-sharma-birthday-2026',
      wishingUrl: 'https://vishlink.app/wish/priya-sharma-birthday-2026',
      template: TEMPLATES[0],
      senderName: 'Kunal Vishu',
      receiverName: 'Priya Sharma',
      specialMessage: 'Wishing you a day filled with endless love, laughter, and golden memories!',
      uploadedImages: [
        'https://images.unsplash.com/photo-1518199266791-5375a83190b7?auto=format&fit=crop&q=80&w=300',
        'https://images.unsplash.com/photo-1513201099705-a9746e1e201f?auto=format&fit=crop&q=80&w=300',
      ],
      themeColor: 'Rose Pink',
      totalPrice: 199,
      purchaseDate: '24 Oct 2025',
      status: 'Active & Ready',
      musicTrack: 'Happy Birthday LoFi Remix',
    },
  ]);

  const [wishlistCount] = useState<number>(3);

  // Helper to extract image URL safely from template database object
  const getTemplateImageUrl = (t: any): string => {
    if (!t) return 'https://images.unsplash.com/photo-1518199266791-5375a83190b7?auto=format&fit=crop&q=80&w=800';
    if (typeof t.image === 'string' && t.image.trim()) return t.image.trim();
    if (typeof t.imageUrl === 'string' && t.imageUrl.trim()) return t.imageUrl.trim();
    if (t.imageUrl && typeof t.imageUrl === 'object') {
      if (t.imageUrl.url && typeof t.imageUrl.url === 'string' && t.imageUrl.url.trim()) {
        return t.imageUrl.url.trim();
      }
      if (t.imageUrl.secure_url && typeof t.imageUrl.secure_url === 'string' && t.imageUrl.secure_url.trim()) {
        return t.imageUrl.secure_url.trim();
      }
      if (t.imageUrl.path && typeof t.imageUrl.path === 'string' && t.imageUrl.path.trim()) {
        return t.imageUrl.path.trim();
      }
    }
    return 'https://images.unsplash.com/photo-1518199266791-5375a83190b7?auto=format&fit=crop&q=80&w=800';
  };

  // Sync initial route from URL path / query param and support browser Back/Forward
  useEffect(() => {
    const applyRouteFromUrl = () => {
      try {
        const path = (window.location.pathname || '/').toLowerCase().replace(/\/+$/, '') || '/';
        const params = new URLSearchParams(window.location.search || '');
        const queryPage = (params.get('page') || '').toLowerCase();

        if (path.startsWith('/category/')) {
          const cat = decodeURIComponent(path.replace('/category/', '').trim());
          setSelectedOccasion(cat || 'all');
          setCurrentPage('all-templates');
        } else if (path === '/templates' || path === '/all-templates' || queryPage === 'all-templates') {
          setCurrentPage('all-templates');
        } else if (path === '/profile' || queryPage === 'profile') {
          setCurrentPage('profile');
        } else if (path === '/admin' || queryPage === 'admin') {
          setCurrentPage('admin');
        } else if (path === '/chat' || path === '/ai-chat' || queryPage === 'ai-chat') {
          setCurrentPage('ai-chat');
        } else if (path === '/about' || queryPage === 'about') {
          setCurrentPage('about');
        } else if (path === '/contact' || queryPage === 'contact') {
          setCurrentPage('contact');
        } else if (path === '/terms' || queryPage === 'terms') {
          setCurrentPage('terms');
        } else if (path === '/faqs' || queryPage === 'faqs') {
          setCurrentPage('faqs');
        } else if (path === '/validity' || queryPage === 'validity') {
          setCurrentPage('validity');
        } else if (path === '/' && !queryPage) {
          setCurrentPage('home');
        }
      } catch {
        // Ignore malformed URLs safely
      }
    };

    applyRouteFromUrl();
    window.addEventListener('popstate', applyRouteFromUrl);
    return () => window.removeEventListener('popstate', applyRouteFromUrl);
  }, []);

  // Fetch Live Templates from Backend MongoDB API (/api/templates) with cache + retry for Render cold starts
  useEffect(() => {
    let isCancelled = false;

    // 1. Show cached real templates immediately while refreshing from server
    const cachedTemplatesRaw = safeGetItem('vishlink_cached_templates');
    if (cachedTemplatesRaw) {
      try {
        const cachedList = JSON.parse(cachedTemplatesRaw);
        if (Array.isArray(cachedList) && cachedList.length > 0) {
          setTemplates(cachedList);
        }
      } catch {
        safeRemoveItem('vishlink_cached_templates');
      }
    }

    const mapTemplates = (rawList: any[]): TemplateItem[] =>
      rawList
        .filter((t: any) => t && typeof t === 'object')
        .map((t: any, idx: number) => {
          const rawTags = Array.isArray(t.tags)
            ? t.tags.map((tag: any) => String(tag || '').trim()).filter(Boolean)
            : typeof t.tags === 'string' && t.tags.trim()
            ? t.tags.split(',').map((s: string) => s.trim()).filter(Boolean)
            : [];
          return {
            id: String(t._id || t.id || `tpl-${idx}`),
            title: String(t.webName || 'Wishing Template'),
            price: typeof t.priceForTemporary === 'number' && !Number.isNaN(t.priceForTemporary) ? t.priceForTemporary : Number(t.priceForTemporary) || 0,
            originalPrice: typeof t.priceForPermanent === 'number' && !Number.isNaN(t.priceForPermanent) ? t.priceForPermanent : Number(t.priceForPermanent) || 399,
            image: getTemplateImageUrl(t),
            description: String(t.description || 'Custom interactive wishing webpage'),
            occasions: rawTags.length > 0 ? rawTags : ['birthday', 'all'],
            rating: 4.9,
            reviewsCount: Number(t.soldOut) || 42,
            includes: ['Interactive Web Page', 'Custom Photos', 'Music Track', 'Custom Wish Message'],
            customizableFields: ['Recipient Name', 'Sender Name', 'Special Message', 'Uploaded Photos'],
            previewUrl: typeof t.webUrl === 'string' ? t.webUrl : undefined,
            imageNeeded: typeof t.imageNeeded === 'number' && !Number.isNaN(t.imageNeeded) ? t.imageNeeded : 5,
            badge: Number(t.priority) > 5 ? 'Top Rated' : undefined,
          };
        });

    const loadTemplatesWithRetry = async () => {
      const delays = [0, 2500, 5000];
      for (let attempt = 0; attempt < delays.length; attempt++) {
        if (isCancelled) return;
        if (delays[attempt] > 0) {
          await new Promise((r) => setTimeout(r, delays[attempt]));
        }
        if (isCancelled) return;
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

        try {
          const res = await fetch('/api/templates');
          if (!res.ok) {
            // Retry on Render cold-start / proxy errors
            if ((res.status === 502 || res.status === 503 || res.status === 504) && attempt < delays.length - 1) {
              continue;
            }
            return;
          }
          const data = await safeParseJsonResponse(res);
          if (data && data.success && Array.isArray(data.templates) && data.templates.length > 0) {
            const mapped = mapTemplates(data.templates);
            if (!isCancelled && mapped.length > 0) {
              setTemplates(mapped);
              safeSetItem('vishlink_cached_templates', JSON.stringify(mapped));
            }
            return;
          }
          return;
        } catch (err) {
          if (attempt === delays.length - 1) {
            console.warn('Could not load live templates after retries:', err);
          }
        }
      }
    };

    loadTemplatesWithRetry();
    return () => {
      isCancelled = true;
    };
  }, []);

  // Load User & Selected Template from LocalStorage safely to prevent white screens on refresh / WebViews
  useEffect(() => {
    const cachedUser = safeGetItem('vishlink_user');
    if (cachedUser) {
      try {
        const parsedUser = JSON.parse(cachedUser);
        if (parsedUser && typeof parsedUser === 'object') {
          setCurrentUser(parsedUser);
        }
      } catch (e) {
        console.warn('User cache parse error:', e);
        safeRemoveItem('vishlink_user');
      }
    }

    const cachedTemplate = safeGetItem('vishlink_selected_template');
    if (cachedTemplate) {
      try {
        const parsedTpl = JSON.parse(cachedTemplate);
        if (parsedTpl && typeof parsedTpl === 'object' && parsedTpl.id && parsedTpl.title) {
          setSelectedTemplateForCustomize({
            ...parsedTpl,
            occasions: Array.isArray(parsedTpl.occasions) ? parsedTpl.occasions : ['all'],
            includes: Array.isArray(parsedTpl.includes) ? parsedTpl.includes : [],
            customizableFields: Array.isArray(parsedTpl.customizableFields) ? parsedTpl.customizableFields : [],
          });
        }
      } catch (e) {
        console.warn('Template cache parse error:', e);
        safeRemoveItem('vishlink_selected_template');
      }
    }

    const token = safeGetItem('vishlink_token');
    if (token) {
      fetch('/api/auth/me', {
        headers: { Authorization: `Bearer ${token}` },
      })
        .then(async (res) => {
          if (res.status === 401 || res.status === 403) {
            safeRemoveItem('vishlink_token');
            safeRemoveItem('vishlink_user');
            setCurrentUser(null);
            return null;
          }
          if (!res.ok) return null;
          return safeParseJsonResponse(res);
        })
        .then((data) => {
          if (data && data.success && data.user) {
            setCurrentUser(data.user);
            safeSetItem('vishlink_user', JSON.stringify(data.user));
          }
        })
        .catch((err) => {
          console.warn('Auth check network warning:', err);
        });
    }
  }, []);


  // Page Switcher Helper with clean URL updates for SEO & Back/Forward navigation
  const getPagePath = (page: PageType, occasion?: string | null): string => {
    switch (page) {
      case 'home': return '/';
      case 'all-templates': return `/category/${encodeURIComponent((occasion || 'all').toLowerCase())}`;
      case 'about': return '/about';
      case 'contact': return '/contact';
      case 'faqs': return '/faqs';
      case 'validity': return '/validity';
      case 'terms': return '/terms';
      case 'profile': return '/profile';
      case 'admin': return '/admin';
      case 'ai-chat': return '/chat';
      case 'customize': return '/customize';
      default: return '/';
    }
  };

  const navigateToPage = (page: PageType, occasionOverride?: string | null) => {
    setCurrentPage(page);
    try {
      const nextPath = getPagePath(page, occasionOverride !== undefined ? occasionOverride : selectedOccasion);
      if (window.location.pathname !== nextPath) {
        window.history.pushState({ page }, '', nextPath);
      }
    } catch {
      // Ignore history API errors safely
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Section scroll handler for Home Page
  const handleNavigateToSection = (sectionId: string) => {
    if (currentPage !== 'home') {
      navigateToPage('home');
      setTimeout(() => {
        const el = document.getElementById(sectionId);
        if (el) el.scrollIntoView({ behavior: 'smooth' });
      }, 100);
    } else {
      const el = document.getElementById(sectionId);
      if (el) el.scrollIntoView({ behavior: 'smooth' });
    }
  };

  const handleSelectOccasion = (occasionName: string) => {
    setSelectedOccasion(occasionName);
    navigateToPage('all-templates', occasionName);
  };

  const handleOpenCustomize = (template: TemplateItem) => {
    setSelectedTemplateForCustomize(template);
    safeSetItem('vishlink_selected_template', JSON.stringify(template));
    navigateToPage('customize');
  };

  const handleBuyNow = (newOrder: PurchasedOrder) => {
    setPurchasedOrders((prev) => [newOrder, ...prev]);
    navigateToPage('profile');
  };

  return (
    <div className="min-h-screen bg-white font-sans text-slate-800 antialiased selection:bg-rose-100 selection:text-[#e15b70]">
      {/* Main Navigation Bar */}
      <Navbar
        wishlistCount={wishlistCount}
        onOpenProfile={() => navigateToPage('profile')}
        onOpenAiChat={() => {
          setChatInitialMode('admin');
          navigateToPage('ai-chat');
        }}
        onOpenAdmin={() => navigateToPage('admin')}
        onOpenAuth={() => setIsAuthModalOpen(true)}
        onSelectOccasion={handleSelectOccasion}
        onSearch={(query) => {
          setSelectedOccasion(query);
          navigateToPage('all-templates');
        }}
        onNavigateToSection={handleNavigateToSection}
        currentUser={currentUser}
        currentPage={currentPage}
      />

      {/* 3. Dynamic Page View */}
      <main>
        {(() => {
          const catSeo = currentPage === 'all-templates' ? getCategorySeo(selectedOccasion) : null;
          return (
        <SeoHead
          title={
            currentPage === 'home'
              ? 'VishLink - Personalized Birthday, Anniversary & Proposal Wishing Website Links India'
              : currentPage === 'all-templates' && catSeo
              ? catSeo.metaTitle
              : currentPage === 'customize'
              ? `Customize ${selectedTemplateForCustomize?.title || 'Wishing Webpage'} | VishLink`
              : currentPage === 'profile'
              ? 'My Purchased Wishing Links & Profile | VishLink'
              : currentPage === 'faqs'
              ? 'FAQs & Guide - WhatsApp Wishing Website Links | VishLink'
              : currentPage === 'about'
              ? 'About VishLink - Digital Wishing Website Platform'
              : currentPage === 'contact'
              ? 'Contact Support | VishLink'
              : currentPage === 'validity'
              ? 'Link Validity & Plans (3 Months & Permanent) | VishLink'
              : currentPage === 'terms'
              ? 'Terms & Privacy Policy | VishLink'
              : currentPage === 'admin'
              ? 'Admin Master Control Center | VishLink'
              : 'VishLink - Personalized Wishing Website Links'
          }
          description={
            currentPage === 'all-templates' && catSeo
              ? catSeo.metaDescription
              : currentPage === 'faqs'
              ? 'Answers to common questions about creating, customizing, pricing, and sharing personalized wishing website links on VishLink.'
              : currentPage === 'validity'
              ? 'Compare VishLink temporary (3-month) and permanent lifetime wishing website link plans.'
              : currentPage === 'about'
              ? 'Learn how VishLink helps you turn birthdays, anniversaries, proposals, and festivals into interactive surprise websites.'
              : undefined
          }
          canonicalPath={
            currentPage === 'all-templates'
              ? `/category/${encodeURIComponent((selectedOccasion || 'all').toLowerCase())}`
              : getPagePath(currentPage, selectedOccasion)
          }
          noIndex={currentPage === 'admin' || currentPage === 'profile' || currentPage === 'ai-chat'}
        />
          );
        })()}
        {currentPage === 'home' && (
          <>
            <Hero
              onExploreTemplates={() => navigateToPage('all-templates')}
              onHowItWorks={() => handleNavigateToSection('how-it-works')}
            />

            <ShopByOccasion
              selectedOccasion={selectedOccasion}
              onSelectOccasion={handleSelectOccasion}
              onViewAll={() => navigateToPage('all-templates')}
            />

            <TemplateSlider
              templates={templates}
              selectedOccasion={selectedOccasion}
              onOpenCustomizeModal={handleOpenCustomize}
              onViewAllTemplates={() => navigateToPage('all-templates')}
            />

            <HowItWorks />

            <WhyVishLink />

            <TestimonialsSlider />

            <InstagramBanner />

            <SeoFaqSection />

            <FeedbackSection />
          </>
        )}

        {currentPage === 'all-templates' && (
          <AllTemplatesPage
            templates={templates}
            initialCategory={selectedOccasion}
            onCategoryChange={(cat) => {
              setSelectedOccasion(cat);
              try {
                const nextPath = `/category/${encodeURIComponent((cat || 'all').toLowerCase())}`;
                if (window.location.pathname !== nextPath) {
                  window.history.replaceState({ page: 'all-templates', cat }, '', nextPath);
                }
              } catch {
                // ignore
              }
            }}
            onBack={() => navigateToPage('home')}
            onOpenCustomizeModal={handleOpenCustomize}
          />
        )}

        {currentPage === 'customize' && (
          selectedTemplateForCustomize ? (
            <CustomizePage
              template={selectedTemplateForCustomize}
              onBack={() => navigateToPage('home')}
              onBuyNow={handleBuyNow}
              onExploreFreeTemplates={() => handleSelectOccasion('free')}
              onOpenChatSupport={() => {
                setChatInitialMode('admin');
                navigateToPage('ai-chat');
              }}
            />
          ) : (
            <AllTemplatesPage
              templates={templates}
              initialCategory={selectedOccasion}
              onBack={() => navigateToPage('home')}
              onOpenCustomizeModal={handleOpenCustomize}
            />
          )
        )}

        {currentPage === 'profile' && (
          <ProfilePage
            purchasedOrders={purchasedOrders}
            onBack={() => navigateToPage('home')}
            onExploreTemplates={() => navigateToPage('all-templates')}
            onLogout={() => setCurrentUser(null)}
            onOpenAdmin={() => navigateToPage('admin')}
          />
        )}

        {currentPage === 'admin' && (
          currentUser?.isAdmin || currentUser?.role === 'admin' ? (
            <AdminPage onBack={() => navigateToPage('home')} />
          ) : (
            <div className="min-h-[70vh] flex flex-col items-center justify-center p-6 text-center">
              <div className="w-16 h-16 bg-amber-100 rounded-full flex items-center justify-center text-amber-600 mb-4 text-2xl font-bold">
                🛡️
              </div>
              <h2 className="text-xl font-bold text-slate-900 mb-2">Admin Access Required</h2>
              <p className="text-sm text-slate-600 max-w-md mb-6">
                Only authorized VishLink administrators can access this control panel. Please log in with your admin account.
              </p>
              <button
                onClick={() => navigateToPage('home')}
                className="px-6 py-2.5 bg-slate-900 text-white rounded-xl text-xs font-bold hover:bg-slate-800 transition cursor-pointer"
              >
                Return to Home
              </button>
            </div>
          )
        )}

        {currentPage === 'about' && (
          <AboutPage
            onBack={() => navigateToPage('home')}
            onExploreTemplates={() => navigateToPage('all-templates')}
          />
        )}

        {currentPage === 'contact' && <ContactPage onBack={() => navigateToPage('home')} />}

        {currentPage === 'terms' && <TermsPage onBack={() => navigateToPage('home')} />}

        {currentPage === 'faqs' && (
          <FaqsPage
            onBack={() => navigateToPage('home')}
            onExploreTemplates={() => navigateToPage('all-templates')}
          />
        )}

        {currentPage === 'validity' && (
          <ValidityPage
            onBack={() => navigateToPage('home')}
            onExploreTemplates={() => navigateToPage('all-templates')}
          />
        )}

        {currentPage === 'ai-chat' && (
          <AiChatPage
            initialMode={chatInitialMode}
            currentUser={currentUser}
            onOpenAuth={() => setIsAuthModalOpen(true)}
            onBack={() => {
              setChatInitialMode('admin');
              navigateToPage('home');
            }}
          />
        )}
      </main>

      {/* 4. Footer */}
      <Footer
        onNavigateToSection={handleNavigateToSection}
        onNavigateToPage={navigateToPage}
      />

      {/* 5. Auth Modal */}
      <AuthModal
        isOpen={isAuthModalOpen}
        onClose={() => setIsAuthModalOpen(false)}
        onSuccess={(user) => {
          setCurrentUser(user);
        }}
      />

      {/* 6. PWA Custom Install Popup Banner */}
      <PwaInstallPrompt />
    </div>
  );
}

