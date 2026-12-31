import React, { useState } from 'react';
import { ChevronDown, HelpCircle } from 'lucide-react';
import { HOME_FAQS } from '../data/seoPages';

export const SeoFaqSection: React.FC = () => {
  const [openIndex, setOpenIndex] = useState<number | null>(0);

  return (
    <section id="faqs" className="py-14 px-4 bg-slate-50 border-t border-slate-100">
      <div className="max-w-4xl mx-auto space-y-8">
        <div className="text-center space-y-2.5">
          <span className="inline-flex items-center gap-1.5 bg-white text-[#e15b70] text-xs font-bold px-3.5 py-1.5 rounded-full border border-rose-200 shadow-2xs">
            <HelpCircle className="w-3.5 h-3.5" /> Frequently Asked Questions
          </span>
          <h2 className="font-serif text-2xl sm:text-4xl font-bold text-slate-900 tracking-tight">
            Everything About Personalized Wishing Links
          </h2>
          <p className="text-slate-600 text-xs sm:text-sm max-w-xl mx-auto">
            Quick answers about creating free birthday wishing links, anniversary love story websites, viral proposal links, and WhatsApp sharing.
          </p>
        </div>

        <div className="space-y-3">
          {HOME_FAQS.map((faq, idx) => {
            const isOpen = openIndex === idx;
            return (
              <div
                key={faq.question}
                className="bg-white rounded-2xl border border-slate-200/80 shadow-2xs overflow-hidden"
              >
                <button
                  type="button"
                  onClick={() => setOpenIndex(isOpen ? null : idx)}
                  className="w-full flex items-center justify-between gap-4 px-5 py-4 text-left cursor-pointer hover:bg-rose-50/40 transition-colors"
                  aria-expanded={isOpen}
                >
                  <span className="font-bold text-slate-900 text-sm sm:text-base">
                    {faq.question}
                  </span>
                  <ChevronDown
                    className={`w-4 h-4 text-[#e15b70] shrink-0 transition-transform duration-200 ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                  />
                </button>
                {isOpen && (
                  <div className="px-5 pb-4 text-xs sm:text-sm text-slate-600 leading-relaxed border-t border-slate-100 pt-3">
                    {faq.answer}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
};
