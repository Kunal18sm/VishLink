export interface CategoryFaq {
  question: string;
  answer: string;
}

export interface CategorySeoConfig {
  slug: string;
  metaTitle: string;
  metaDescription: string;
  badge: string;
  h1: string;
  subtitle: string;
  seoHeading: string;
  seoParagraphs: string[];
  highlights: string[];
  faqs: CategoryFaq[];
}

export const HOME_FAQS: CategoryFaq[] = [
  {
    question: 'Birthday wishing link kaise banaye WhatsApp ke liye?',
    answer:
      'VishLink par koi bhi birthday template chuno, birthday person ka naam, apna naam, wish message aur photos add karo (optional song & theme select karo), aur order submit karte hi aapko ek custom shareable link mil jata hai jise 1 click me WhatsApp ya Instagram par bhej sakte ho.',
  },
  {
    question: 'Is there a free personalized wishing website link generator?',
    answer:
      'Yes! VishLink offers free temporary wishing templates alongside affordable premium designs and permanent lifetime links. You can create and preview custom surprise pages without any coding or app installation.',
  },
  {
    question: 'Can I make a custom anniversary love story or couple website in India?',
    answer:
      'Yes. Our anniversary and couple templates let you add your partner name, love letter, photos, romantic background music, and relationship moments — with instant UPI/GPay/Paytm and Razorpay payment support in India.',
  },
  {
    question: 'Do you have the runaway "No" button Valentine proposal link?',
    answer:
      'Yes! VishLink includes the viral "Will You Be My Valentine?" interactive proposal webpage where the "No" button playfully runs away when clicked or hovered, ending with fireworks and your personal message.',
  },
  {
    question: 'Can I create a cute sorry / apology website link for my girlfriend or boyfriend?',
    answer:
      'Yes. Pick a template from our Sorry & Love category to build a heartfelt digital apology website with your personal message, memories, and calming music — much more memorable than a plain WhatsApp text.',
  },
  {
    question: 'How long does a VishLink wishing webpage stay live?',
    answer:
      'Temporary wishing links stay active for 3 months, perfect for birthdays, proposals, and festivals. Permanent wishing links stay stored for long-term memories so you can revisit them anytime from your profile.',
  },
];

export const CATEGORY_SEO_MAP: Record<string, CategorySeoConfig> = {
  all: {
    slug: 'all',
    metaTitle: 'All Wishing Website Templates - Birthday, Anniversary, Proposal & Free Links | VishLink',
    metaDescription:
      'Explore all personalized wishing website templates on VishLink. Create interactive 3D birthday cake links, anniversary love story sites, runaway No button proposals, sorry links & free WhatsApp wish pages.',
    badge: 'Full VishLink Catalog',
    h1: 'Personalized Wishing Website Templates',
    subtitle:
      'Create custom birthday, anniversary, proposal, apology, and festival surprise websites with photos, music, and instant WhatsApp sharing — no coding required.',
    seoHeading: 'One Platform for Every Digital Surprise Link in India',
    seoParagraphs: [
      'Instead of sending a plain WhatsApp message, VishLink lets you turn birthdays, anniversaries, proposals, apologies, and festivals into interactive surprise websites that open right on any phone browser.',
      'Choose free wishing templates or upgrade to permanent lifetime hosting using UPI, GPay, Paytm, or Razorpay. Every link is mobile-friendly, fast-loading, and ready to share in under 60 seconds.',
    ],
    highlights: ['Free & Paid UPI Options', 'Up to 5 Custom Photos', 'Background Music Tracks', '1-Click WhatsApp Share'],
    faqs: HOME_FAQS.slice(0, 3),
  },
  birthday: {
    slug: 'birthday',
    metaTitle: 'Birthday Wishing Website Link Generator (3D Cake, Photos & Music) | VishLink',
    metaDescription:
      'Create a personalized birthday wishing website link with 3D virtual cake cutting, candle blow, photos, song & secret note. Free & UPI options, instant WhatsApp share in India.',
    badge: 'Most Popular • Birthday Links',
    h1: 'Birthday Wishing Website Link Generator',
    subtitle:
      'Surprise your sister, brother, best friend, or partner with an interactive 3D birthday cake website featuring photos, music, confetti, and your custom wish message.',
    seoHeading: 'Birthday Wishing Link Kaise Banaye — Instant Online Maker',
    seoParagraphs: [
      'Looking to create a custom birthday wishing link with name, photo, and song for WhatsApp? Pick any VishLink birthday template, enter recipient and sender names, upload favorite photos, write your wish, and get a unique surprise webpage link.',
      'Unlike basic greeting cards that fade into chat history, an interactive 3D cake cutting and candle-blow website turns midnight wishes into an unforgettable experience on Android and iPhone.',
    ],
    highlights: ['3D Cake & Candle Blow FX', 'Photos + Custom Song', 'Midnight WhatsApp Surprise', '3-Month & Lifetime Plans'],
    faqs: [
      {
        question: 'Birthday wishing link kaise banaye apne dost ya partner ke liye?',
        answer: 'Upar koi bhi Birthday template select karo, naam, message aur photos daalo, aur submit karte hi aapka WhatsApp birthday link ready ho jayega.',
      },
      {
        question: 'Kya free birthday wishing link bana sakte hain?',
        answer: 'Haan, VishLink par free aur budget-friendly dono birthday templates available hain. Permanent lifetime hosting ke liye one-time UPI/Razorpay payment kar sakte ho.',
      },
    ],
  },
  anniversary: {
    slug: 'anniversary',
    metaTitle: 'Custom Anniversary Love Story Website Link for Couples India | VishLink',
    metaDescription:
      'Build a romantic anniversary love story website link for your boyfriend, girlfriend, husband or wife. Add couple photos, love letters, music & timeline. UPI supported, share on WhatsApp.',
    badge: 'Romantic • Anniversary Websites',
    h1: 'Custom Anniversary Love Story Website Links',
    subtitle:
      'Celebrate your journey together with a private romantic webpage featuring your couple photos, heartfelt love letter, background melody, and relationship memories.',
    seoHeading: 'A Personalized Digital Gift Made for Indian Couples',
    seoParagraphs: [
      'Skip generic anniversary quotes and surprise your boyfriend, girlfriend, husband, or wife with a custom anniversary website link built specifically for mobile WhatsApp sharing.',
      'Add your favorite memories, choose a romantic theme color, attach a personal message, and keep it forever with our Permanent Lifetime plan.',
    ],
    highlights: ['Couple Memory Gallery', 'Heartfelt Love Letters', 'Romantic Music Track', 'Permanent Keepsake Link'],
    faqs: [
      {
        question: 'How do I create an anniversary website link for my boyfriend or girlfriend?',
        answer: 'Select an anniversary template, enter both names, write your love message, upload couple photos, and share the generated link on WhatsApp at midnight.',
      },
    ],
  },
  valentines: {
    slug: 'valentines',
    metaTitle: "Will You Be My Valentine? Runaway 'No' Button Link Generator | VishLink",
    metaDescription:
      "Create the viral 'Will You Be My Valentine?' proposal website link where the No button runs away! Customize names, photos, music & romantic fireworks. Instant WhatsApp share.",
    badge: 'Viral • Proposal Links',
    h1: "Will You Be My Valentine? & Runaway 'No' Button Link Maker",
    subtitle:
      'Build a playful, romantic proposal webpage where the "No" button playfully dodges away, ending with sweet fireworks and your custom message.',
    seoHeading: 'Create the Viral Runaway "No" Proposal Website in 60 Seconds',
    seoParagraphs: [
      'Want to ask your crush or partner out in a fun, unforgettable way? VishLink lets you personalize a cute proposal website link with names, photos, romantic notes, and fireworks — ready to send via WhatsApp or Instagram DM.',
      'Works smoothly on every phone browser with zero coding and no app downloads required.',
    ],
    highlights: ['Runaway "No" Button Game', 'Fireworks & Rose Petals', 'Works on Every Phone', 'Instant DM / WhatsApp Share'],
    faqs: [
      {
        question: 'Does the runaway "No" button proposal link work on mobile phones?',
        answer: 'Yes, VishLink proposal websites are mobile-first and work smoothly in WhatsApp, Instagram, Chrome, and Safari browsers.',
      },
    ],
  },
  couple: {
    slug: 'couple',
    metaTitle: 'Personalized Couple Website Link Maker for Boyfriend & Girlfriend | VishLink',
    metaDescription:
      'Design a custom couple surprise webpage for your boyfriend or girlfriend with photos, secret notes, romantic music & WhatsApp link delivery. Made for India with UPI support.',
    badge: 'Couple Specials',
    h1: 'Personalized Couple Surprise Websites',
    subtitle:
      'Turn your favorite memories, inside jokes, and love notes into a private website link made just for the two of you.',
    seoHeading: 'Long-Distance & Romantic Digital Surprises',
    seoParagraphs: [
      'Whether it is a monthly milestone, long-distance surprise, or just a "thinking of you" moment, a custom couple webpage feels far more personal than a text message.',
      'Keep your surprise accessible anytime with temporary 3-month or permanent lifetime links.',
    ],
    highlights: ['Private Shareable URL', 'Up to 5 Couple Photos', 'Custom Theme & Song', 'Instant UPI / Razorpay'],
    faqs: [
      {
        question: 'Can long-distance couples open the link from anywhere?',
        answer: 'Yes, every VishLink page is hosted in the cloud so your partner can open it anywhere in the world right from WhatsApp.',
      },
    ],
  },
  sorry: {
    slug: 'sorry',
    metaTitle: 'Cute Sorry Website Link for Girlfriend & Boyfriend | Apology Link Maker - VishLink',
    metaDescription:
      'Make a heartfelt cute sorry / apology website link for your girlfriend, boyfriend, or best friend. Add personal message, photos & calming music. Instant WhatsApp share in India.',
    badge: 'Heartfelt • Apology Links',
    h1: 'Sorry & Apology Website Link Maker',
    subtitle:
      'When a plain "I am sorry" text is not enough, send a thoughtful custom apology webpage with your heartfelt note, shared memories, and gentle music.',
    seoHeading: 'Make Up With a Cute Digital Apology Link',
    seoParagraphs: [
      'Searching for a cute sorry website link for your girlfriend, boyfriend, or best friend in India? VishLink helps you express genuine feelings with a personalized webpage that stands out and shows real effort.',
      'Write from the heart, add your happiest photos together, pick a soothing song, and share the link privately on WhatsApp.',
    ],
    highlights: ['Heartfelt Apology Note', 'Shared Photo Memories', 'Private WhatsApp Link', 'Mobile-Friendly Design'],
    faqs: [
      {
        question: 'Can I make a sorry website link for my girlfriend or boyfriend quickly?',
        answer: 'Yes! Pick a Sorry & Love template, write your personal apology message, upload photos, and share the generated link in under a minute.',
      },
    ],
  },
  'best friend': {
    slug: 'best friend',
    metaTitle: 'Best Friend Surprise & Funny Roast Website Link Maker | VishLink',
    metaDescription:
      'Create a fun best friend birthday, friendship day, or funny roast website link with meme vibes, custom nicknames, group photos & party music. Instant WhatsApp share.',
    badge: 'BFF & Friendship',
    h1: 'Best Friend Surprise & Funny Roast Websites',
    subtitle:
      'Celebrate your crazy bond with a personalized BFF webpage packed with inside jokes, childhood memories, photos, and upbeat music.',
    seoHeading: 'Make Your Bestie Smile (or Laugh) With a Custom Link',
    seoParagraphs: [
      'Perfect for Best Friend birthdays, Friendship Day, farewells, or fun roasts. Add funny nicknames, favorite photos, and share straight to your friend group on WhatsApp.',
    ],
    highlights: ['Inside Jokes & Memories', 'Party Background Music', 'Group WhatsApp Ready', 'Free & Paid Templates'],
    faqs: [
      {
        question: 'Are these best friend links easy to share in WhatsApp groups?',
        answer: 'Yes, every generated link includes a 1-click WhatsApp share button so you can send it to your bestie or entire squad instantly.',
      },
    ],
  },
  free: {
    slug: 'free',
    metaTitle: 'Free Wishing Website Link Generator (Birthday, Love & WhatsApp) | VishLink',
    metaDescription:
      'Create free personalized wishing website links with custom name, message, photos & music on VishLink. Instant WhatsApp share, no coding or app download required.',
    badge: '100% Free Templates',
    h1: 'Free Wishing Website Link Generator',
    subtitle:
      'Try our free interactive wishing templates — add names, messages, and photos to generate a shareable WhatsApp surprise link at ₹0.',
    seoHeading: 'Create Free Custom Wishing Links Without Coding',
    seoParagraphs: [
      'Looking for a free birthday wishing link generator in India? Start with our free collection to create instant personalized webpages with zero cost.',
      'When you want premium 3D animations or permanent lifetime hosting, you can upgrade anytime using UPI or Razorpay.',
    ],
    highlights: ['₹0 Free Templates', 'Zero Coding Needed', 'Works on Mobile & PC', 'Instant Link Delivery'],
    faqs: [
      {
        question: 'Are the free wishing templates really ₹0?',
        answer: 'Yes! All templates listed in the Free category can be created on the temporary plan for ₹0.',
      },
    ],
  },
  family: {
    slug: 'family',
    metaTitle: 'Family Celebration & Parents Wishing Website Link Maker | VishLink',
    metaDescription:
      'Create warm personalized wishing website links for Mom, Dad, siblings, and family celebrations with family photos, messages & soothing music.',
    badge: 'Family & Parents',
    h1: 'Family & Parents Wishing Website Links',
    subtitle:
      'Celebrate Mom, Dad, grandparents, and siblings with a heartfelt digital greeting page filled with cherished family photos and blessings.',
    seoHeading: 'Heartwarming Digital Wishes for Every Family Member',
    seoParagraphs: [
      'Send a thoughtful personalized webpage for Mother’s Day, Father’s Day, parents’ anniversary, or family birthdays — easy to open on any family member’s phone.',
    ],
    highlights: ['Simple Mobile Experience', 'Family Photo Gallery', 'Warm Music & Themes', 'Instant WhatsApp Share'],
    faqs: [],
  },
  festival: {
    slug: 'festival',
    metaTitle: 'Festival Wishing Website Link Maker (Diwali, New Year, Eid & Holi) | VishLink',
    metaDescription:
      'Create custom festive wishing website links for Diwali, New Year, Christmas, Holi, and Eid with your family name, greetings & glowing animations for WhatsApp groups.',
    badge: 'Festive Specials',
    h1: 'Custom Festival Wishing Website Links',
    subtitle:
      'Replace forwarded images with your own interactive Diwali, New Year, Christmas, or festive greeting link personalized with your family name.',
    seoHeading: 'Stand Out in Every Family WhatsApp Group',
    seoParagraphs: [
      'Generate a unique festive webpage in seconds featuring glowing lights, traditional melodies, and your personal greeting message ready to broadcast on WhatsApp.',
    ],
    highlights: ['Diwali, Eid & New Year', 'Family Name Customizer', 'WhatsApp Broadcast Ready', 'Fast Mobile Loading'],
    faqs: [],
  },
};

export function getCategorySeo(category?: string | null): CategorySeoConfig {
  const key = String(category || 'all').trim().toLowerCase();
  if (key === "valentine's" || key === 'valentine') return CATEGORY_SEO_MAP.valentines;
  if (key === 'festivals') return CATEGORY_SEO_MAP.festival;
  if (key === 'bff' || key === 'friendship') return CATEGORY_SEO_MAP['best friend'];
  if (CATEGORY_SEO_MAP[key]) return CATEGORY_SEO_MAP[key];

  const pretty = key ? key.charAt(0).toUpperCase() + key.slice(1) : 'All';
  return {
    ...CATEGORY_SEO_MAP.all,
    slug: key || 'all',
    metaTitle: `${pretty} Wishing Website Templates & Custom Links | VishLink`,
    metaDescription: `Create personalized ${pretty.toLowerCase()} wishing website links with custom photos, music, and messages on VishLink. Instant WhatsApp sharing in India.`,
    h1: `${pretty} Wishing Website Templates`,
  };
}
