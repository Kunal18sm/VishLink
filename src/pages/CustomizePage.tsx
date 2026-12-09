import React, { useState, useMemo } from 'react';
import {
  Sparkles,
  ShoppingBag,
  Check,
  Upload,
  Image as ImageIcon,
  CreditCard,
  ArrowLeft,
  ArrowRight,
  Share2,
  Trash2,
  AlertCircle,
  QrCode,
  Gift,
  Play,
  ExternalLink,
  Heart,
  Loader2,
  Headphones,
  MessageSquare,
  Star,
  CheckCircle2,
  Send,
  AlertTriangle,
  X,
  Settings,
  Clock,
} from 'lucide-react';
import { TemplateItem, PurchasedOrder } from '../types';
import { InstagramBanner } from '../components/InstagramBanner';
import { LoadingOverlay } from '../components/LoadingOverlay';
import { launchRazorpayCheckout } from '../utils/razorpay';
import { logClientError } from '../utils/errorLogger';


interface CustomizePageProps {
  template: TemplateItem & { imageNeeded?: number };
  onBack: () => void;
  onBuyNow: (purchasedOrder: PurchasedOrder) => void;
  onExploreFreeTemplates?: () => void;
  onOpenChatSupport?: () => void;
}

export const CustomizePage: React.FC<CustomizePageProps> = ({
  template,
  onBack,
  onBuyNow,
  onExploreFreeTemplates,
  onOpenChatSupport,
}) => {
  // Empty default names per user instruction (only specialMessage is pre-filled)
  const [receiverName, setReceiverName] = useState('');
  const [senderName, setSenderName] = useState('');
  const [specialMessage, setSpecialMessage] = useState(
    'Wishing you a day filled with endless love, laughter, and golden memories!'
  );
  const [themeColor, setThemeColor] = useState('Rose Pink');
  const [musicTrack, setMusicTrack] = useState('Happy Birthday LoFi Remix');
  const [isTemporary, setIsTemporary] = useState(true);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [filePreviews, setFilePreviews] = useState<string[]>([]);
  const [paymentProofFile, setPaymentProofFile] = useState<File | null>(null);
  const [paymentMethod, setPaymentMethod] = useState<'razorpay' | 'manual_upi'>('manual_upi');
  const [showRazorpayNoticeModal, setShowRazorpayNoticeModal] = useState(false);

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  const reportCustomizeError = (msg: string, errorType = 'Validation Error') => {
    setErrorMsg(msg);
    logClientError({
      errorMessage: msg,
      errorType,
      details: { templateId: template.id, templateTitle: template.title },
    });
  };

  // Feedback modal state
  const [isFeedbackModalOpen, setIsFeedbackModalOpen] = useState(false);
  const [feedbackRating, setFeedbackRating] = useState(5);
  const [feedbackName, setFeedbackName] = useState('');
  const [feedbackText, setFeedbackText] = useState('');
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  const [feedbackSubmitted, setFeedbackSubmitted] = useState(false);

  const handleFeedbackSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!feedbackText.trim()) return;
    setFeedbackLoading(true);
    try {
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: feedbackName.trim() || 'Anonymous User',
          rating: feedbackRating,
          suggestion: feedbackText.trim(),
        }),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        setFeedbackSubmitted(true);
        setFeedbackText('');
        setFeedbackName('');
      }
    } catch (err) {
      console.error('Feedback submit error:', err);
    } finally {
      setFeedbackLoading(false);
    }
  };

  // Required photos count for this template from database
  const requiredPhotosCount =
    typeof template.imageNeeded === 'number' ? template.imageNeeded : 5;

  // Permanent price calculation
  const permanentPrice = template.originalPrice && template.originalPrice > template.price
    ? template.originalPrice
    : template.price + 200;

  // Effective price depending on temporary vs permanent plan selection
  const totalPrice = isTemporary ? template.price : permanentPrice;
  const isFreePlan = isTemporary && template.price === 0;

  // 3-Month expiry date text for temporary plan
  const expiryDateText = useMemo(() => {
    const d = new Date();
    d.setMonth(d.getMonth() + 3);
    return d.toLocaleDateString('en-GB', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  }, []);

  const handleMultipleFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files) {
      const filesArr = Array.from(e.target.files).slice(0, requiredPhotosCount);
      setSelectedFiles((prev) => [...prev, ...filesArr].slice(0, requiredPhotosCount));

      filesArr.forEach((file) => {
        const reader = new FileReader();
        reader.onload = (ev) => {
          if (ev.target?.result) {
            setFilePreviews((prev) =>
              [...prev, ev.target!.result as string].slice(0, requiredPhotosCount)
            );
          }
        };
        reader.readAsDataURL(file as Blob);
      });
    }
  };

  const handleRemoveImage = (index: number) => {
    setFilePreviews((prev) => prev.filter((_, i) => i !== index));
    setSelectedFiles((prev) => prev.filter((_, i) => i !== index));
  };

  const handleOpenLivePreview = () => {
    const url =
      template.previewUrl ||
      `https://all-sub-websites.onrender.com/wish/${template.id}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleRazorpayCheckout = async () => {
    setErrorMsg('');

    if (!receiverName.trim()) {
      reportCustomizeError("Please enter Recipient's Name.");
      const el = document.getElementById('recipient-name-input');
      el?.focus();
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    if (!senderName.trim()) {
      reportCustomizeError("Please enter Your Name.");
      const el = document.getElementById('sender-name-input');
      el?.focus();
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    if (!specialMessage.trim()) {
      reportCustomizeError('Please enter a Wish Message.');
      const el = document.getElementById('special-message-input');
      el?.focus();
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    if (requiredPhotosCount > 0 && selectedFiles.length < requiredPhotosCount) {
      reportCustomizeError(`Please upload ${requiredPhotosCount} photo(s) required for this template.`);
      const el = document.getElementById('photo-upload-section');
      el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    setLoading(true);

    try {
      // 1. Launch Razorpay Standard Checkout Modal
      const paymentResponse = await launchRazorpayCheckout({
        amountInPaise: Math.round(totalPrice * 100),
        currency: 'INR',
        name: 'VishLink',
        description: `Wishing Link for ${receiverName.trim()}`,
        prefill: {
          name: senderName.trim(),
        },
        notes: {
          templateTitle: template.title,
          isTemporary: isTemporary ? 'true' : 'false',
          receiverName: receiverName.trim(),
        },
      });

      // 2. Submit order to server with verified Razorpay details
      const formData = new FormData();
      formData.append('templateId', template.id);
      formData.append('webName', template.title);
      formData.append('senderName', senderName.trim());
      formData.append('receiverName', receiverName.trim());
      formData.append('specialMessage', specialMessage.trim());
      formData.append('musicTrack', musicTrack);
      formData.append('themeColor', themeColor);
      formData.append('isTemporary', isTemporary ? 'true' : 'false');
      formData.append('purchaseMode', 'razorpay');
      formData.append('totalPrice', String(totalPrice));
      formData.append('razorpayPaymentId', paymentResponse.razorpay_payment_id);
      formData.append('razorpayOrderId', paymentResponse.razorpay_order_id);
      formData.append('razorpaySignature', paymentResponse.razorpay_signature);

      selectedFiles.forEach((file) => {
        formData.append('images', file);
      });

      const token = localStorage.getItem('vishlink_token');
      const headers: HeadersInit = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const res = await fetch('/api/orders', {
        method: 'POST',
        headers,
        body: formData,
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Purchase order failed');
      }

      const purchasedOrder: PurchasedOrder = {
        id: data.order.id,
        wishingSlug: data.order.wishingSlug,
        wishingUrl: data.order.wishingUrl,
        template,
        senderName: data.order.senderName,
        receiverName: data.order.receiverName,
        specialMessage: data.order.specialMessage,
        uploadedImages: data.order.uploadedImages,
        themeColor: data.order.themeColor,
        totalPrice: data.order.totalPrice,
        purchaseDate: data.order.purchaseDate,
        status: data.order.status,
        musicTrack: data.order.musicTrack,
      };

      onBuyNow(purchasedOrder);
    } catch (err: any) {
      console.error('Razorpay checkout error:', err);
      if (err.message && !err.message.includes('closed by the user')) {
        setErrorMsg(err.message || 'Payment or order generation failed');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleSubmitOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');

    // Strict Validations
    if (!receiverName.trim()) {
      reportCustomizeError("Kripya Recipient's Name (To) zaroor bharein.");
      return;
    }

    if (!senderName.trim()) {
      reportCustomizeError("Kripya Your Name (From) zaroor bharein.");
      return;
    }

    if (!specialMessage.trim()) {
      reportCustomizeError('Kripya Personalized Wish Message zaroor bharein.');
      return;
    }

    if (requiredPhotosCount > 0 && selectedFiles.length < requiredPhotosCount) {
      reportCustomizeError(
        `Is template ke liye exactly ${requiredPhotosCount} photo(s) upload karna zaroori hai. (Aapne ${selectedFiles.length} photo upload ki hai)`
      );
      return;
    }

    // Payment proof screenshot is strictly mandatory for paid orders
    if (totalPrice > 0 && paymentMethod === 'manual_upi' && !paymentProofFile) {
      reportCustomizeError('Payment screenshot upload karna zaroori hai. Kripya apna payment screenshot upload karein.');
      const proofEl = document.getElementById('payment-proof-input');
      proofEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      return;
    }

    setLoading(true);

    try {
      const formData = new FormData();
      formData.append('templateId', template.id);
      formData.append('webName', template.title);
      formData.append('senderName', senderName.trim());
      formData.append('receiverName', receiverName.trim());
      formData.append('specialMessage', specialMessage.trim());
      formData.append('musicTrack', musicTrack);
      formData.append('themeColor', themeColor);
      formData.append('isTemporary', isTemporary ? 'true' : 'false');
      formData.append('purchaseMode', 'upi');
      formData.append('totalPrice', String(totalPrice));

      selectedFiles.forEach((file) => {
        formData.append('images', file);
      });

      if (paymentProofFile && totalPrice > 0) {
        formData.append('paymentProof', paymentProofFile);
      }

      const token = localStorage.getItem('vishlink_token');
      const headers: HeadersInit = {};
      if (token) headers['Authorization'] = `Bearer ${token}`;

      const res = await fetch('/api/orders', {
        method: 'POST',
        headers,
        body: formData,
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.message || 'Purchase order failed');
      }

      // Trigger parent callback
      const purchasedOrder: PurchasedOrder = {
        id: data.order.id,
        wishingSlug: data.order.wishingSlug,
        wishingUrl: data.order.wishingUrl,
        template,
        senderName: data.order.senderName,
        receiverName: data.order.receiverName,
        specialMessage: data.order.specialMessage,
        uploadedImages: data.order.uploadedImages,
        themeColor: data.order.themeColor,
        totalPrice: data.order.totalPrice,
        purchaseDate: data.order.purchaseDate,
        status: data.order.status,
        musicTrack: data.order.musicTrack,
      };

      onBuyNow(purchasedOrder);
    } catch (err: any) {
      setErrorMsg(err.message || 'Something went wrong while generating wish link');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="py-8 bg-slate-50 min-h-[85vh]">
      <div className="max-w-6xl mx-auto px-4">
        {/* Back Button */}
        <button
          onClick={onBack}
          className="inline-flex items-center gap-2 text-slate-600 hover:text-[#e15b70] text-xs font-bold mb-6 transition-colors cursor-pointer bg-white px-4 py-2 rounded-xl border border-slate-200 shadow-2xs"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Back to Home</span>
        </button>

        {/* Header */}
        <div className="mb-8">
          <span className="text-[#e15b70] text-xs font-bold uppercase tracking-wider bg-rose-50 px-3 py-1 rounded-full border border-rose-100">
            Personalize & Generate Wishing Webpage
          </span>
          <h1 className="font-sans text-2xl sm:text-3xl font-bold text-slate-900 mt-2 tracking-tight">
            Customize {template.title}
          </h1>
          <p className="text-slate-500 text-xs sm:text-sm mt-1">
            Fill in the required details below to generate your custom interactive wishing website link.
          </p>
        </div>

        {errorMsg && (
          <div className="mb-6 rounded-2xl bg-red-50 p-4 text-xs font-semibold text-red-600 border border-red-200 flex items-center gap-2">
            <AlertCircle className="h-4 w-4 shrink-0 text-red-500" />
            <span>{errorMsg}</span>
          </div>
        )}

        {/* Main Grid Layout */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start relative z-0">
          {/* Left Side: Live Preview Panel */}
          <div className="lg:col-span-5 bg-gradient-to-br from-[#fff7f8] via-[#fff1f3] to-[#ffebee] p-6 rounded-3xl border border-rose-100 shadow-xs space-y-4 lg:sticky lg:top-24 z-10">
            <div className="flex items-center justify-between">
              <span className="inline-flex items-center gap-1.5 bg-white text-[#e15b70] text-xs font-bold px-3 py-1 rounded-full shadow-2xs border border-rose-100">
                <Heart className="w-3.5 h-3.5 fill-[#e15b70]" />
                Selected Template Preview
              </span>
            </div>

            {/* Template Cover Image + Play Icon Live Demo Overlay */}
            <div className="bg-white rounded-2xl overflow-hidden shadow-md border border-rose-100 p-1 bg-slate-900/5">
              <div
                onClick={handleOpenLivePreview}
                className="relative aspect-[16/11] flex items-center justify-center overflow-hidden rounded-xl cursor-pointer group"
                title="Click to view live template preview link"
              >
                <img
                  src={template.image}
                  alt={template.title}
                  className="w-full h-full object-contain rounded-xl group-hover:scale-105 transition-transform duration-500"
                />

                {/* Play Button Overlay */}
                <div className="absolute inset-0 flex items-center justify-center bg-slate-950/25 group-hover:bg-slate-950/40 transition-colors">
                  <div className="flex items-center gap-2 bg-white/95 text-slate-900 text-xs font-extrabold px-4 py-2 rounded-full shadow-lg border border-white group-hover:scale-110 transition-transform">
                    <Play className="w-4 h-4 fill-[#e15b70] text-[#e15b70]" />
                    <span>Live Demo Preview</span>
                    <ExternalLink className="w-3.5 h-3.5 text-slate-400" />
                  </div>
                </div>
              </div>
            </div>

          </div>

          {/* Right Side: Form Inputs */}
          <div className="lg:col-span-7 bg-white p-6 sm:p-8 rounded-3xl border border-rose-100/90 shadow-xl shadow-rose-900/5 hover:shadow-2xl transition-all duration-300 relative z-0">
            <form onSubmit={handleSubmitOrder} className="space-y-5">
              <div>
                <div className="grid grid-cols-1 gap-4">
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                      Recipient's Name (To) *
                    </label>
                    <input
                      id="recipient-name-input"
                      type="text"
                      required
                      value={receiverName}
                      onChange={(e) => setReceiverName(e.target.value)}
                      placeholder="Enter recipient's name"
                      className="w-full rounded-xl border border-slate-200 px-4 py-3 text-base focus:border-[#e15b70] focus:outline-hidden focus:ring-2 focus:ring-rose-100"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                      Your Name (From) *
                    </label>
                    <input
                      id="sender-name-input"
                      type="text"
                      required
                      value={senderName}
                      onChange={(e) => setSenderName(e.target.value)}
                      placeholder="Enter your name"
                      className="w-full rounded-xl border border-slate-200 px-4 py-3 text-base focus:border-[#e15b70] focus:outline-hidden focus:ring-2 focus:ring-rose-100"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-sm font-semibold text-slate-700 mb-1.5">
                  Personalized Wish Message *
                </label>
                <textarea
                  id="special-message-input"
                  rows={3}
                  required
                  value={specialMessage}
                  onChange={(e) => setSpecialMessage(e.target.value)}
                  placeholder="Write your emotional message for the surprise site..."
                  className="w-full rounded-xl border border-slate-200 p-4 text-base focus:border-[#e15b70] focus:outline-hidden focus:ring-2 focus:ring-rose-100"
                />
              </div>

              {requiredPhotosCount > 0 && (
                <div id="photo-upload-section">
                  <label className="text-sm font-semibold text-slate-700 mb-2 flex items-center gap-2">
                    <ImageIcon className="w-4 h-4 text-[#e15b70]" />
                    Upload Photos ({requiredPhotosCount} photo{requiredPhotosCount > 1 ? 's' : ''} required *)
                  </label>
                  <div className="relative border-2 border-dashed border-rose-200 rounded-2xl bg-rose-50/50 p-6 text-center hover:bg-rose-50 transition">
                    <input
                      type="file"
                      multiple
                      accept="image/*"
                      onChange={handleMultipleFiles}
                      className="absolute inset-0 opacity-0 cursor-pointer z-10"
                    />
                    <Upload className="mx-auto h-8 w-8 text-[#e15b70] mb-2" />
                    <p className="text-sm font-bold text-slate-800">
                      Click or drag & drop {requiredPhotosCount} photo{requiredPhotosCount > 1 ? 's' : ''}
                    </p>
                    <p className="text-xs text-slate-500 mt-1">
                      Supports JPG, PNG, WebP
                    </p>
                  </div>

                  {/* Uploaded Photos Thumbnails rendered directly below Upload button */}
                  {filePreviews.length > 0 && (
                    <div className="mt-3 p-3.5 bg-slate-50 rounded-2xl border border-slate-200 space-y-2">
                      <p className="text-sm font-bold text-slate-700">
                        Uploaded Photos ({filePreviews.length}/{requiredPhotosCount}):
                      </p>
                      <div className="flex gap-2.5 overflow-x-auto pb-1">
                        {filePreviews.map((img, i) => (
                          <div
                            key={i}
                            className="relative h-14 w-14 shrink-0 rounded-xl overflow-hidden border-2 border-rose-200 shadow-2xs group"
                          >
                            <img src={img} alt="" className="h-full w-full object-cover" />
                            <button
                              type="button"
                              onClick={() => handleRemoveImage(i)}
                              className="absolute right-1 top-1 rounded-full bg-black/70 p-1 text-white hover:bg-red-500 transition"
                              title="Remove photo"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              <div className="space-y-4">
                <p className="text-sm font-semibold text-slate-700 flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-[#e15b70]" />
                  Select Plan & Validity
                </p>

                {/* Validity Toggle */}
                <div className="grid grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setIsTemporary(true)}
                    className={`p-3.5 rounded-2xl border text-left transition ${
                      isTemporary
                        ? 'border-[#e15b70] bg-rose-50/60 ring-2 ring-rose-100'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <p className="text-sm font-bold text-slate-900">Temporary Link</p>
                    <p className="text-xs text-slate-500 mt-1">
                      Valid for 3 Months ({template.price === 0 ? 'FREE' : `₹${template.price}`})
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsTemporary(false)}
                    className={`p-3.5 rounded-2xl border text-left transition ${
                      !isTemporary
                        ? 'border-[#e15b70] bg-rose-50/60 ring-2 ring-rose-100'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <p className="text-sm font-bold text-slate-900">Permanent Link</p>
                    <p className="text-xs text-slate-500 mt-1">
                      Lifetime Access (₹{permanentPrice})
                    </p>
                  </button>
                </div>

                {/* Payment Section (Rendered ONLY if totalPrice > 0) */}
                {totalPrice > 0 ? (
                  <div className="rounded-3xl border border-rose-200/90 bg-white p-5 shadow-xs space-y-4">
                    <div className="flex items-center justify-between pb-2 border-b border-slate-100">
                      <h4 className="text-sm font-bold text-slate-900">Choose Payment Method</h4>
                      <span className="shrink-0 whitespace-nowrap bg-emerald-50 text-emerald-700 text-[10px] font-bold px-2 py-0.5 rounded-full border border-emerald-200">
                        100% Secure
                      </span>
                    </div>

                    {/* Method Tabs: UPI & QR vs Razorpay */}
                    <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100/80 rounded-2xl">
                      <button
                        type="button"
                        onClick={() => setPaymentMethod('manual_upi')}
                        className={`py-2 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                          paymentMethod === 'manual_upi'
                            ? 'bg-white text-slate-900 shadow-xs border border-slate-200/80'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <QrCode className="w-3.5 h-3.5 text-emerald-600" />
                        <span>UPI & QR</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => setPaymentMethod('razorpay')}
                        className={`py-2 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 cursor-pointer ${
                          paymentMethod === 'razorpay'
                            ? 'bg-white text-slate-900 shadow-xs border border-slate-200/80'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        <CreditCard className="w-3.5 h-3.5 text-[#e15b70]" />
                        <span>Razorpay</span>
                      </button>
                    </div>

                    {/* Razorpay Option Content */}
                    {paymentMethod === 'razorpay' ? (
                      <div className="space-y-3.5 pt-1">
                        {errorMsg && (
                          <div className="p-3 bg-red-50 border border-red-200 text-red-600 rounded-xl text-xs flex items-center gap-2 text-left font-medium">
                            <AlertCircle className="w-4 h-4 shrink-0 text-red-500" />
                            <span>{errorMsg}</span>
                          </div>
                        )}

                        {/* Compact Gateway Notice Card with Spinning Gear */}
                        <div className="rounded-2xl border border-amber-200/90 bg-amber-50/70 p-4 sm:p-5 text-left space-y-3.5 shadow-xs">
                          <div className="flex items-start gap-3">
                            <div className="w-10 h-10 rounded-xl bg-amber-100 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0 mt-0.5 shadow-2xs">
                              <Settings className="w-5 h-5 animate-spin" style={{ animationDuration: '4s' }} />
                            </div>
                            <div className="flex-1 min-w-0">
                              <h4 className="font-bold text-slate-900 text-sm">
                                Razorpay Currently Unavailable
                              </h4>
                              <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                                Online payment via Razorpay is currently undergoing maintenance. Please complete your order using <strong className="text-slate-900 font-semibold">UPI &amp; QR</strong>, or contact admin support if you need any assistance.
                              </p>
                            </div>
                          </div>

                          <div className="pt-0.5 flex flex-col sm:flex-row gap-2">
                            <button
                              type="button"
                              onClick={() => setPaymentMethod('manual_upi')}
                              className="flex-1 py-2.5 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 active:scale-[0.99] text-white font-bold text-xs shadow-xs transition-all flex items-center justify-center gap-2 cursor-pointer"
                            >
                              <QrCode className="w-4 h-4" />
                              <span>Pay via UPI &amp; QR</span>
                            </button>

                            {onOpenChatSupport && (
                              <button
                                type="button"
                                onClick={onOpenChatSupport}
                                className="py-2.5 px-4 rounded-xl bg-white hover:bg-slate-50 active:scale-[0.99] text-slate-800 border border-slate-300 hover:border-slate-400 font-bold text-xs transition-all flex items-center justify-center gap-2 cursor-pointer shadow-2xs"
                              >
                                <MessageSquare className="w-4 h-4 text-rose-500" />
                                <span>Chat with Admin</span>
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    ) : (
                      /* UPI Transfer Option */
                      <div className="space-y-3 pt-1">
                        <div className="text-center space-y-2">
                          <p className="text-xs font-bold text-slate-700">
                            Scan QR Code or pay via UPI App:
                          </p>
                          <a
                            href={`upi://pay?pa=yash.97184@ybl&pn=VishLink&am=${totalPrice}&cu=INR&tn=VishLink%20Purchase`}
                            className="inline-flex items-center justify-center gap-2 w-full bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs py-2.5 px-4 rounded-xl shadow-xs transition"
                          >
                            <CreditCard className="w-4 h-4" />
                            <span>Click to Pay (₹{totalPrice})</span>
                          </a>
                        </div>

                        <div className="pt-1 text-center">
                          <img
                            src="https://res.cloudinary.com/dcw90tnk1/image/upload/v1768291694/wishLink_dev/gedbuqpryaj7oqo8c3v1.png"
                            alt="UPI QR Code"
                            className="mx-auto h-32 w-32 rounded-xl border border-slate-200 shadow-2xs"
                          />
                        </div>

                        <div className="text-left bg-slate-50 p-3 rounded-xl border border-slate-200">
                          <label className="block text-xs font-bold text-slate-700 mb-1">
                            Upload Payment Screenshot
                          </label>
                          <input
                            id="payment-proof-input"
                            type="file"
                            accept="image/*"
                            required={totalPrice > 0}
                            onChange={(e) => {
                              if (e.target.files && e.target.files[0]) {
                                setPaymentProofFile(e.target.files[0]);
                                setErrorMsg('');
                              }
                            }}
                            className="w-full text-xs text-slate-500 file:mr-2 file:rounded-xl file:border-0 file:bg-rose-100 file:px-2.5 file:py-1.5 file:text-xs file:font-semibold file:text-[#e15b70] cursor-pointer"
                          />
                          {paymentProofFile && (
                            <p className="text-xs font-semibold text-emerald-600 mt-1">
                              ✓ Screenshot selected: {paymentProofFile.name}
                            </p>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                ) : (
                  /* FREE TEMPLATE BANNER (NO PAYMENT DETAILS AT ALL!) */
                  <div className="p-4 bg-emerald-50/80 border border-emerald-200/80 rounded-2xl text-center">
                    <p className="text-sm font-extrabold text-emerald-700 flex items-center justify-center gap-1.5">
                      <Sparkles className="w-4 h-4 text-emerald-600" />
                      🎉 Free Template Selected! No Payment Required.
                    </p>
                    <p className="text-xs text-emerald-600 mt-1">
                      Your 3-Month Temporary Wish Link will be generated 100% free of cost instantly.
                    </p>
                  </div>
                )}
              </div>

              {/* Action Button for Free Plan or Manual UPI fallback */}
              {(totalPrice === 0 || paymentMethod === 'manual_upi') && (
                <div className="space-y-2">
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full flex items-center justify-center gap-2 rounded-2xl bg-gradient-to-r from-[#e15b70] to-[#d4485e] py-3.5 text-base font-extrabold text-white shadow-md shadow-rose-200 hover:opacity-95 disabled:opacity-50 transition cursor-pointer"
                  >
                    {loading ? (
                      <>
                        <Loader2 className="h-5 w-5 animate-spin" />
                        <span>Creating Wishing Webpage...</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="h-4 w-4" />
                        <span>Submit &amp; Create</span>
                      </>
                    )}
                  </button>

                  {/* Plan & Expiry Notice beneath button */}
                  <div className="text-center pt-0.5">
                    {isTemporary ? (
                      <p className="text-xs text-slate-600 flex items-center justify-center gap-1.5 font-medium">
                        <Clock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        <span>
                          <strong className="text-slate-800 font-semibold">Temporary Plan</strong> · Valid for 3 Months (Expires on{' '}
                          <span className="text-[#e15b70] font-bold">{expiryDateText}</span>)
                        </span>
                      </p>
                    ) : (
                      <p className="text-xs text-slate-600 flex items-center justify-center gap-1.5 font-medium">
                        <Sparkles className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        <span>
                          <strong className="text-slate-800 font-semibold">Permanent Plan</strong> · Lifetime Access (Never Expires)
                        </span>
                      </p>
                    )}
                  </div>
                </div>
              )}

              {/* Try Free Templates Option */}
              {onExploreFreeTemplates && (
                <div className="pt-4 text-center border-t border-slate-100 space-y-2">
                  <p className="text-xs text-slate-500 font-medium">Want to test VishLink first without paying?</p>
                  <button
                    type="button"
                    onClick={onExploreFreeTemplates}
                    className="animate-glow-shine inline-flex items-center gap-2 text-xs font-black text-[#e15b70] hover:text-[#c94358] bg-gradient-to-r from-rose-50 via-rose-100 to-rose-50 border-2 border-rose-300 px-6 py-3 rounded-2xl transition-all cursor-pointer shadow-md"
                  >
                    <Gift className="w-4 h-4 text-[#e15b70] animate-bounce" />
                    <span>Try Free Templates First 🎁</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </form>
          </div>
        </div>

        {/* Support & Feedback Banner Section (Placed right above InstagramBanner) */}
        <div className="mt-10 bg-gradient-to-r from-slate-900 via-slate-800 to-slate-900 rounded-3xl p-5 sm:p-6 text-white border border-slate-700/80 shadow-xl">
          <div className="flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="space-y-1 text-center sm:text-left">
              <div className="flex items-center justify-center sm:justify-start gap-2">
                <span className="bg-rose-500/20 text-rose-300 text-[11px] font-bold px-3 py-0.5 rounded-full border border-rose-500/30 uppercase tracking-wider">
                  24/7 Support & Feedback
                </span>
              </div>
              <h3 className="text-base sm:text-lg font-bold text-white font-serif">
                Need Support or Have Feedback?
              </h3>
              <p className="text-xs text-slate-300">
                Chat with our live support team or share your suggestions to help us improve VishLink!
              </p>
            </div>

            <div className="flex items-center gap-3 w-full sm:w-auto shrink-0 flex-wrap sm:flex-nowrap justify-center">
              {/* Chat Support Button */}
              <button
                type="button"
                onClick={onOpenChatSupport}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 bg-gradient-to-r from-amber-400 to-amber-500 hover:from-amber-500 hover:to-amber-600 text-slate-950 font-extrabold text-xs py-3 px-5 rounded-2xl shadow-md transition active:scale-95 cursor-pointer"
              >
                <Headphones className="w-4 h-4 text-slate-950" />
                <span>Chat Support</span>
              </button>

              {/* Feedback Button */}
              <button
                type="button"
                onClick={() => {
                  setFeedbackSubmitted(false);
                  setIsFeedbackModalOpen(true);
                }}
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 bg-white/10 hover:bg-white/20 border border-white/20 text-white font-extrabold text-xs py-3 px-5 rounded-2xl transition active:scale-95 cursor-pointer"
              >
                <MessageSquare className="w-4 h-4 text-rose-400" />
                <span>Give Feedback</span>
              </button>
            </div>
          </div>
        </div>

        {/* Instagram Social Banner */}
        <div className="mt-8">
          <InstagramBanner />
        </div>

        {/* Feedback Modal Popup */}
        {isFeedbackModalOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4 animate-in fade-in">
            <div className="bg-slate-900 border border-slate-800 text-white rounded-3xl p-6 sm:p-8 max-w-lg w-full shadow-2xl relative">
              <button
                onClick={() => setIsFeedbackModalOpen(false)}
                className="absolute top-4 right-4 bg-white/10 hover:bg-white/20 text-slate-300 rounded-full w-8 h-8 flex items-center justify-center text-lg transition cursor-pointer"
              >
                &times;
              </button>

              {feedbackSubmitted ? (
                <div className="text-center py-6 space-y-3">
                  <div className="w-14 h-14 bg-emerald-500/20 text-emerald-400 rounded-full flex items-center justify-center mx-auto">
                    <CheckCircle2 className="w-8 h-8" />
                  </div>
                  <h3 className="text-lg font-bold text-white">Thank You for Your Feedback!</h3>
                  <p className="text-xs text-slate-300 leading-relaxed">
                    Your response has been submitted successfully. We review every suggestion to make VishLink even better!
                  </p>
                  <button
                    onClick={() => setIsFeedbackModalOpen(false)}
                    className="mt-4 bg-rose-500 hover:bg-rose-600 text-white font-bold text-xs py-2.5 px-6 rounded-xl transition cursor-pointer"
                  >
                    Close
                  </button>
                </div>
              ) : (
                <form onSubmit={handleFeedbackSubmit} className="space-y-4">
                  <div className="flex items-center gap-2">
                    <Heart className="w-5 h-5 text-[#e15b70]" />
                    <h3 className="text-lg font-bold text-white">Share Your Feedback</h3>
                  </div>
                  <p className="text-xs text-slate-400">
                    Have a suggestion or feature idea? Tell us how we can improve your link creation experience!
                  </p>

                  {/* Rating stars */}
                  <div className="flex items-center gap-1.5 py-1">
                    {[1, 2, 3, 4, 5].map((star) => (
                      <button
                        key={star}
                        type="button"
                        onClick={() => setFeedbackRating(star)}
                        className="p-1 cursor-pointer"
                      >
                        <Star
                          className={`w-6 h-6 ${
                            star <= feedbackRating ? 'text-amber-400 fill-amber-400' : 'text-slate-600'
                          }`}
                        />
                      </button>
                    ))}
                    <span className="text-xs font-bold text-amber-300 ml-2">{feedbackRating}/5 Stars</span>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1">
                      Your Name (Optional)
                    </label>
                    <input
                      type="text"
                      value={feedbackName}
                      onChange={(e) => setFeedbackName(e.target.value)}
                      placeholder="Enter your name"
                      className="w-full rounded-xl bg-slate-950 border border-slate-800 px-3.5 py-2.5 text-xs text-white placeholder-slate-500 focus:border-[#e15b70] focus:outline-hidden"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-slate-300 mb-1">
                      Feedback / Suggestion *
                    </label>
                    <textarea
                      rows={3}
                      required
                      value={feedbackText}
                      onChange={(e) => setFeedbackText(e.target.value)}
                      placeholder="Write your feedback or suggestions here..."
                      className="w-full rounded-xl bg-slate-950 border border-slate-800 p-3 text-xs text-white placeholder-slate-500 focus:border-[#e15b70] focus:outline-hidden"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={feedbackLoading}
                    className="w-full bg-gradient-to-r from-[#e15b70] to-[#d4485e] hover:opacity-95 text-white font-extrabold text-xs py-3 rounded-xl shadow-md transition cursor-pointer flex items-center justify-center gap-2"
                  >
                    {feedbackLoading ? (
                      <span>Submitting...</span>
                    ) : (
                      <>
                        <Send className="w-4 h-4" />
                        <span>Submit Feedback</span>
                      </>
                    )}
                  </button>
                </form>
              )}
            </div>
          </div>
        )}

        {/* Razorpay Not Integrated Notice Modal */}
        {showRazorpayNoticeModal && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/60 backdrop-blur-xs animate-in fade-in">
            <div className="bg-white rounded-3xl max-w-sm w-full p-5 sm:p-6 space-y-4 shadow-2xl border border-slate-100 text-left relative">
              <button
                type="button"
                onClick={() => setShowRazorpayNoticeModal(false)}
                className="absolute top-4 right-4 p-1.5 rounded-full text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>

              <div className="w-12 h-12 rounded-2xl bg-amber-100 border border-amber-200 text-amber-700 flex items-center justify-center">
                <Settings className="w-6 h-6 animate-spin" style={{ animationDuration: '4s' }} />
              </div>

              <div className="space-y-1">
                <h3 className="font-serif text-lg font-bold text-slate-900 pt-1">
                  Razorpay Currently Unavailable
                </h3>
                <p className="text-xs text-slate-600 leading-relaxed pt-0.5">
                  Online payment via Razorpay is temporarily unavailable. Please complete your order using <strong className="text-slate-900 font-semibold">UPI &amp; QR</strong> payment.
                </p>
              </div>

              <div className="p-3 bg-slate-50 rounded-2xl border border-slate-200 text-xs text-slate-700">
                <p className="font-semibold text-slate-800">
                  Need any assistance with your order?
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Our admin support team is available live to help you verify payments or answer queries.
                </p>
              </div>

              <div className="pt-1 flex flex-col gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setShowRazorpayNoticeModal(false);
                    setPaymentMethod('manual_upi');
                  }}
                  className="w-full py-3 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs transition flex items-center justify-center gap-2 cursor-pointer"
                >
                  <QrCode className="w-4 h-4" />
                  <span>Pay via UPI &amp; QR</span>
                </button>

                {onOpenChatSupport && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowRazorpayNoticeModal(false);
                      onOpenChatSupport();
                    }}
                    className="w-full py-2.5 px-4 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold text-xs transition flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <MessageSquare className="w-4 h-4 text-rose-500" />
                    <span>Chat with Admin</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Full-screen Action Loading Overlay */}
        <LoadingOverlay
          isLoading={loading}
          message="Generating Your Wishing Website..."
          subMessage="Please wait a moment while we upload your memories & generate your custom interactive link..."
        />
      </div>
    </div>
  );
};
