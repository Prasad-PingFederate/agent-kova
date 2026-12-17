import { useState } from 'react';
import { Globe, Loader2, Save, Sparkles } from 'lucide-react';
import type { SalesOfferProfile } from '../../lib/types';
import { DetailHint } from './DetailHint';

interface SalesOfferPanelProps {
  offer: SalesOfferProfile;
  analyzingSite: boolean;
  onChangeOffer: (next: SalesOfferProfile) => void;
  onAnalyzeSite: (siteUrl: string) => Promise<void>;
}

export function SalesOfferPanel({
  offer,
  analyzingSite,
  onChangeOffer,
  onAnalyzeSite,
}: SalesOfferPanelProps) {
  const [siteUrlInput, setSiteUrlInput] = useState(offer.productUrl ?? '');
  const [savedNotice, setSavedNotice] = useState(false);

  const handleAnalyze = async (e: React.FormEvent) => {
    e.preventDefault();
    const target = siteUrlInput.trim() || offer.productUrl?.trim() || '';
    if (!target) return;
    await onAnalyzeSite(target);
  };

  const updateField = <K extends keyof SalesOfferProfile>(key: K, value: SalesOfferProfile[K]) => {
    onChangeOffer({ ...offer, [key]: value });
  };

  return (
    <div className="max-w-3xl space-y-5">
      <div className="flex items-center gap-1">
        <h2 className="text-lg font-semibold text-zinc-900 dark:text-zinc-100">
          Your Business, Product &amp; Website
        </h2>
        <DetailHint
          title="Why Set Up Your Product First"
          detail="Point the Sales Agent at your own website and value proposition so every company search, pitch email, and closing reply explains how your product helps buyers."
        />
      </div>

      {/* 1-Click Auto-Fill from User's Own Website */}
      <form
        onSubmit={(e) => void handleAnalyze(e)}
        className="p-4 rounded-xl border border-zinc-200/80 dark:border-white/[0.08] bg-white dark:bg-[#16161B] space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <label
            htmlFor="sales-own-site-url"
            className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5"
          >
            <Globe className="w-3.5 h-3.5 text-[#1D4ED8] dark:text-[#60A5FA]" aria-hidden="true" />
            <span>Auto-Learn From Website</span>
            <DetailHint
              title="Live Site Analysis"
              detail="Reads your live public website to extract your product name, pricing model, value proposition, and target audience automatically."
            />
          </label>
        </div>
        <div className="flex flex-col sm:flex-row gap-2">
          <input
            id="sales-own-site-url"
            type="text"
            value={siteUrlInput}
            onChange={(e) => {
              setSiteUrlInput(e.target.value);
              updateField('productUrl', e.target.value);
            }}
            placeholder="https://yourproduct.com"
            className="flex-1 min-w-0 px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
          />
          <button
            type="submit"
            disabled={analyzingSite || !siteUrlInput.trim()}
            className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-[#1D4ED8] hover:bg-[#1E40AF] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {analyzingSite ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            {analyzingSite ? 'Analyzing Site…' : 'Analyze My Site'}
          </button>
        </div>
      </form>

      {/* Editable Offer Profile Fields */}
      <div className="p-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#111827] space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label
              htmlFor="sales-offer-name"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Product / Company Name
            </label>
            <input
              id="sales-offer-name"
              type="text"
              value={offer.productName}
              onChange={(e) => updateField('productName', e.target.value)}
              placeholder="e.g. Acme Cloud Analytics"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="sales-offer-price"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Price Range / Offer Model
            </label>
            <input
              id="sales-offer-price"
              type="text"
              value={offer.pricePoint}
              onChange={(e) => updateField('pricePoint', e.target.value)}
              placeholder="e.g. $99–$499/mo or Custom Enterprise"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>
        </div>

        <div className="space-y-1.5">
          <label
            htmlFor="sales-offer-value"
            className="block text-xs font-medium text-slate-700 dark:text-slate-300"
          >
            How Your Product Helps Customers (Value Proposition)
          </label>
          <textarea
            id="sales-offer-value"
            rows={3}
            value={offer.valueProposition}
            onChange={(e) => updateField('valueProposition', e.target.value)}
            placeholder="Explain the exact business problem you solve, measurable ROI, and why prospects should buy from your site."
            className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="space-y-1.5">
            <label
              htmlFor="sales-offer-icp"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Ideal Buyer / Target Businesses (ICP)
            </label>
            <input
              id="sales-offer-icp"
              type="text"
              value={offer.targetIcp}
              onChange={(e) => updateField('targetIcp', e.target.value)}
              placeholder="e.g. D2C Shopify brands & SaaS teams (10–200 staff)"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="sales-offer-geo"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Target Geography
            </label>
            <input
              id="sales-offer-geo"
              type="text"
              value={offer.geography}
              onChange={(e) => updateField('geography', e.target.value)}
              placeholder="e.g. Global, US, India, UK"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="space-y-1.5">
            <label
              htmlFor="sales-sender-name"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Your Name
            </label>
            <input
              id="sales-sender-name"
              type="text"
              value={offer.senderName}
              onChange={(e) => updateField('senderName', e.target.value)}
              placeholder="e.g. Alex Rivera"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="sales-sender-role"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Your Role
            </label>
            <input
              id="sales-sender-role"
              type="text"
              value={offer.senderRole}
              onChange={(e) => updateField('senderRole', e.target.value)}
              placeholder="e.g. Growth Lead"
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="sales-booking-link"
              className="block text-xs font-medium text-slate-700 dark:text-slate-300"
            >
              Checkout / Demo / Booking Link
            </label>
            <input
              id="sales-booking-link"
              type="text"
              value={offer.bookingLink}
              onChange={(e) => updateField('bookingLink', e.target.value)}
              placeholder="https://yourproduct.com/demo"
              className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#0B0F19] text-slate-900 dark:text-slate-100 focus:outline-none focus:border-[#1D4ED8]"
            />
          </div>
        </div>

        <div className="pt-2 flex items-center justify-between gap-3">
          <span className="text-xs text-slate-500 dark:text-slate-400">
            Saved automatically to your workspace and used for all pitches and replies.
          </span>
          <button
            type="button"
            onClick={() => {
              setSavedNotice(true);
              setTimeout(() => setSavedNotice(false), 2000);
            }}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-[#1D4ED8] hover:bg-slate-800 dark:hover:bg-[#1E40AF] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" aria-hidden="true" />
            {savedNotice ? 'Profile Saved' : 'Save Offer Profile'}
          </button>
        </div>
      </div>
    </div>
  );
}
