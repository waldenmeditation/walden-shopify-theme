import {
  parseVCard,
  parseCsvOrTextList,
  defaultDeliveryModeForContact,
  computeVolumeTier,
  interpolateCardMessage,
  validateBatchForCheckout,
} from '@theme/gift-studio-parsers';

const STORAGE_KEY = 'walden_gift_studio_draft_v1';

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatMoney(cents, currency = 'USD') {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency,
    }).format((cents || 0) / 100);
  } catch {
    return `$${((cents || 0) / 100).toFixed(2)}`;
  }
}

function makeClientId() {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return `r_${crypto.randomUUID().slice(0, 8)}`;
  }
  return `r_${Math.random().toString(36).slice(2, 10)}`;
}

class GiftStudioApp {
  constructor(root) {
    this.root = root;
    const configEl = root.querySelector('[data-gift-studio-config]');
    this.config = configEl ? JSON.parse(configEl.textContent || '{}') : {};
    this.products = Array.isArray(this.config.products) ? this.config.products : [];
    this.tiers = Array.isArray(this.config.tiers) ? this.config.tiers : [];
    this.maxCardLength = Number(this.config.maxCardLength) || 280;
    this.currency = this.config.currency || 'USD';
    this.apiBaseUrl = String(this.config.apiBaseUrl || '').replace(/\/+$/, '');
    this.freeShippingCode = String(this.config.freeShippingCode || '').trim();

    this.variantIndex = new Map();
    this.selectedVariantByProduct = new Map();
    for (const p of this.products) {
      const variants = p.variants || [];
      const firstAvail = variants.find((v) => v.available) || variants[0];
      if (firstAvail) {
        this.selectedVariantByProduct.set(String(p.id), String(firstAvail.id));
      }
      for (const v of variants) {
        this.variantIndex.set(String(v.id), { product: p, variant: v });
      }
    }

    const firstAvailable = this.findFirstAvailableVariant();
    this.state = {
      mode: 'same', // 'same' | 'per_friend'
      selectedVariantId: firstAvailable ? String(firstAvailable.variant.id) : '',
      senderSignature: '',
      sharedNote: '',
      activeCardClientId: null,
      recipients: [],
    };

    this.touchedFields = new Set();
    this.validationErrors = [];
    this.undoSnapshot = null;
    this.undoTimer = null;
    this.googleContacts = [];
    this.googleSelectedIndices = new Set();
    this.isSubmitting = false;

    this.loadDraft();
    this.bindElements();
    this.bindEvents();
    this.renderAll();
  }

  findFirstAvailableVariant() {
    for (const p of this.products) {
      const avail = (p.variants || []).find((v) => v.available);
      if (avail) return { product: p, variant: avail };
    }
    if (this.products[0]?.variants?.[0]) {
      return { product: this.products[0], variant: this.products[0].variants[0] };
    }
    return null;
  }

  getVariantEntry(variantId) {
    return this.variantIndex.get(String(variantId || '')) || null;
  }

  hasMultipleSamePriceVariants(variantId) {
    const entry = this.getVariantEntry(variantId);
    if (!entry) return false;
    const samePriceAvail = (entry.product.variants || []).filter(
      (v) => v.available && v.priceCents === entry.variant.priceCents
    );
    return samePriceAvail.length > 1;
  }

  loadDraft() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw);
      if (!saved || typeof saved !== 'object') return;
      if (saved.mode === 'same' || saved.mode === 'per_friend') {
        this.state.mode = saved.mode;
      }
      if (saved.selectedVariantId && this.variantIndex.has(String(saved.selectedVariantId))) {
        this.state.selectedVariantId = String(saved.selectedVariantId);
      }
      if (typeof saved.senderSignature === 'string') {
        this.state.senderSignature = saved.senderSignature;
      }
      if (typeof saved.sharedNote === 'string') {
        this.state.sharedNote = saved.sharedNote;
      }
      if (Array.isArray(saved.recipients)) {
        this.state.recipients = saved.recipients
          .filter((r) => r && typeof r === 'object')
          .map((r) => ({
            ...this.createBlankRecipient(),
            ...r,
            variantId: this.variantIndex.has(String(r.variantId))
              ? String(r.variantId)
              : this.state.selectedVariantId,
            address: {
              address1: '',
              address2: '',
              city: '',
              province: '',
              zip: '',
              country: 'US',
              ...(r.address || {}),
            },
          }));
      }
    } catch {
      // Ignore corrupt localStorage drafts
    }
  }

  saveDraft() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch {
      // Storage quota or private browsing
    }
    this.updateClearDraftVisibility();
  }

  createBlankRecipient(overrides = {}) {
    const variantId = overrides.variantId || this.state.selectedVariantId;
    return {
      clientId: makeClientId(),
      name: '',
      email: '',
      phone: '',
      mode: 'claim_link',
      deliveryMethod: 'manual_share',
      allowVariantSwap: this.hasMultipleSamePriceVariants(variantId),
      variantId,
      cardMessage: this.state.sharedNote || '',
      hasCustomCard: false,
      collapsed: false,
      address: {
        address1: '',
        address2: '',
        city: '',
        province: '',
        zip: '',
        country: 'US',
      },
      ...overrides,
    };
  }

  bindElements() {
    const q = (sel) => this.root.querySelector(sel);
    this.els = {
      modeBtns: [...this.root.querySelectorAll('[data-gs-mode]')],
      applyGiftAllBtn: q('[data-gs-apply-gift-all]'),
      clearDraftBtn: q('[data-gs-clear-draft]'),
      tierNodes: [...this.root.querySelectorAll('[data-tier-min]')],
      undoBar: q('[data-gs-undo-bar]'),
      undoMessage: q('[data-gs-undo-message]'),
      undoAction: q('[data-gs-undo-action]'),
      catalogTitle: q('[data-gs-catalog-title]'),
      catalogDesc: q('[data-gs-catalog-desc]'),
      catalogGrid: q('[data-gs-catalog-grid]'),
      reserveBtns: [...this.root.querySelectorAll('[data-gs-reserve]')],
      customReserveInput: q('[data-gs-custom-reserve-input]'),
      customReserveBtn: q('[data-gs-custom-reserve-btn]'),
      addFriendBtn: q('[data-gs-add-friend]'),
      importDropdown: q('[data-gs-import-dropdown]'),
      vcfBtn: q('[data-gs-import-vcf-btn]'),
      vcfInput: q('[data-gs-vcf-input]'),
      googleBtn: q('[data-gs-import-google-btn]'),
      csvBtn: q('[data-gs-import-csv-btn]'),
      androidBtn: q('[data-gs-import-android-btn]'),
      dropzone: q('[data-gs-dropzone]'),
      importStatus: q('[data-gs-import-status]'),
      recipients: q('[data-gs-recipients]'),
      senderInput: q('[data-gs-sender-input]'),
      senderError: q('[data-gs-error="senderSignature"]'),
      sharedNote: q('[data-gs-shared-note]'),
      sharedCount: q('[data-gs-shared-count]'),
      insertFirstNameBtn: q('[data-gs-insert-first-name]'),
      applyAllCardsBtn: q('[data-gs-apply-all-cards]'),
      cardStudio: q('[data-gs-card-studio]'),
      tierNudge: q('[data-gs-tier-nudge]'),
      summaryCount: q('[data-gs-summary-count]'),
      summaryItems: q('[data-gs-summary-items]'),
      summaryBreakdown: q('[data-gs-summary-breakdown]'),
      summarySubtotal: q('[data-gs-summary-subtotal]'),
      summaryDiscountRow: q('[data-gs-summary-discount-row]'),
      summaryDiscountLabel: q('[data-gs-summary-discount-label]'),
      summaryDiscount: q('[data-gs-summary-discount]'),
      summaryTotal: q('[data-gs-summary-total]'),
      summaryErrors: q('[data-gs-summary-errors]'),
      checkoutBtn: q('[data-gs-checkout-btn]'),
      csvDialog: q('[data-gs-csv-dialog]'),
      csvFileBtn: q('[data-gs-csv-file-btn]'),
      csvFileInput: q('[data-gs-csv-file-input]'),
      csvTemplateBtn: q('[data-gs-download-csv-template]'),
      csvTextarea: q('[data-gs-csv-textarea]'),
      csvPreview: q('[data-gs-csv-preview]'),
      csvConfirmBtn: q('[data-gs-csv-confirm]'),
      googleDialog: q('[data-gs-google-dialog]'),
      googleSearch: q('[data-gs-google-search]'),
      googleList: q('[data-gs-google-list]'),
      googleConfirmBtn: q('[data-gs-google-confirm]'),
    };

    if ('contacts' in navigator && 'ContactsManager' in window && this.els.androidBtn) {
      this.els.androidBtn.hidden = false;
    }
  }

  bindEvents() {
    // Mode switcher
    this.els.modeBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.gsMode;
        if (nextMode === this.state.mode) return;
        this.state.mode = nextMode;
        if (nextMode === 'same' && this.state.selectedVariantId) {
          this.state.recipients.forEach((r) => {
            r.variantId = this.state.selectedVariantId;
            r.allowVariantSwap = this.hasMultipleSamePriceVariants(r.variantId);
          });
        }
        this.saveDraft();
        this.renderAll();
      });
    });

    // Apply currently selected catalog gift to all recipients
    this.els.applyGiftAllBtn?.addEventListener('click', () => {
      if (!this.state.selectedVariantId || this.state.recipients.length === 0) return;
      const prevVariants = this.state.recipients.map((r) => ({
        clientId: r.clientId,
        variantId: r.variantId,
        allowVariantSwap: r.allowVariantSwap,
      }));
      this.state.recipients.forEach((r) => {
        r.variantId = this.state.selectedVariantId;
        r.allowVariantSwap = this.hasMultipleSamePriceVariants(r.variantId);
      });
      this.saveDraft();
      this.renderCatalog();
      this.renderRecipients();
      this.renderSummary();
      const entry = this.getVariantEntry(this.state.selectedVariantId);
      this.showUndo(
        `Updated all ${this.state.recipients.length} recipients to ${entry?.product.title || 'selected gift'}.`,
        () => {
          prevVariants.forEach((p) => {
            const target = this.state.recipients.find((r) => r.clientId === p.clientId);
            if (target) {
              target.variantId = p.variantId;
              target.allowVariantSwap = p.allowVariantSwap;
            }
          });
          this.saveDraft();
          this.renderCatalog();
          this.renderRecipients();
          this.renderSummary();
        }
      );
    });

    // Clear draft (undoable)
    this.els.clearDraftBtn?.addEventListener('click', () => {
      const prev = structuredClone(this.state);
      this.state.recipients = [];
      this.state.senderSignature = '';
      this.state.sharedNote = '';
      this.state.activeCardClientId = null;
      this.validationErrors = [];
      this.saveDraft();
      this.renderAll();
      this.showUndo('Cleared gift draft.', () => {
        this.state = prev;
        this.saveDraft();
        this.renderAll();
      });
    });

    // Undo button
    this.els.undoAction?.addEventListener('click', () => {
      if (this.undoSnapshot) {
        const fn = this.undoSnapshot;
        this.hideUndo();
        fn();
      }
    });

    // Quick Reserve-N bulk gift links
    this.els.reserveBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const count = Number(btn.dataset.gsReserve) || 5;
        this.reserveGiftLinks(count);
      });
    });

    this.els.customReserveBtn?.addEventListener('click', () => {
      const raw = Number(this.els.customReserveInput?.value);
      const count = Math.max(1, Math.min(100, Number.isFinite(raw) ? Math.round(raw) : 10));
      this.reserveGiftLinks(count);
    });

    // Add single friend
    this.els.addFriendBtn?.addEventListener('click', () => {
      const rec = this.createBlankRecipient({ mode: 'direct', deliveryMethod: 'manual_share' });
      this.state.recipients.push(rec);
      this.state.activeCardClientId = rec.clientId;
      this.saveDraft();
      this.renderCatalog();
      this.renderRecipients();
      this.renderCards();
      this.renderSummary();
      requestAnimationFrame(() => {
        const input = this.root.querySelector(`[data-field="${rec.clientId}.name"]`);
        input?.focus();
      });
    });

    // Close import dropdown on outside click or Escape
    const closeImportDropdown = () => {
      if (this.els.importDropdown) {
        this.els.importDropdown.open = false;
      }
    };
    document.addEventListener('click', (e) => {
      if (this.els.importDropdown?.open && !this.els.importDropdown.contains(e.target)) {
        closeImportDropdown();
      }
    });
    this.els.importDropdown?.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.els.importDropdown?.open) {
        closeImportDropdown();
        this.els.importDropdown.querySelector('summary')?.focus();
      }
    });

    // Apple Contacts (.vcf)
    this.els.vcfBtn?.addEventListener('click', () => {
      closeImportDropdown();
      this.els.vcfInput?.click();
    });
    this.els.vcfInput?.addEventListener('change', async (e) => {
      const files = [...(e.target.files || [])];
      if (files.length > 0) {
        await this.importContactFiles(files);
        e.target.value = '';
      }
    });

    // Drag & drop (.vcf or .csv)
    if (this.els.dropzone) {
      ['dragenter', 'dragover'].forEach((evt) => {
        this.els.dropzone.addEventListener(evt, (e) => {
          e.preventDefault();
          this.els.dropzone.dataset.dragging = 'true';
        });
      });
      ['dragleave', 'drop'].forEach((evt) => {
        this.els.dropzone.addEventListener(evt, (e) => {
          e.preventDefault();
          this.els.dropzone.dataset.dragging = 'false';
        });
      });
      this.els.dropzone.addEventListener('drop', async (e) => {
        const files = [...(e.dataTransfer?.files || [])];
        if (files.length > 0) {
          await this.importContactFiles(files);
        }
      });
    }

    // Android Contact Picker API
    this.els.androidBtn?.addEventListener('click', async () => {
      closeImportDropdown();
      try {
        const props = ['name', 'email', 'tel', 'address'];
        const picked = await navigator.contacts.select(props, { multiple: true });
        const parsed = (picked || []).map((c) => {
          const a = Array.isArray(c.address) ? c.address[0] : null;
          return {
            name: Array.isArray(c.name) ? c.name[0] || '' : '',
            email: Array.isArray(c.email) ? c.email[0] || '' : '',
            phone: Array.isArray(c.tel) ? c.tel[0] || '' : '',
            address: a
              ? {
                  address1: (a.addressLine || [])[0] || '',
                  address2: (a.addressLine || [])[1] || '',
                  city: a.city || '',
                  province: a.region || '',
                  zip: a.postalCode || '',
                  country: a.country || 'US',
                }
              : null,
            note: '',
          };
        });
        this.addImportedContacts(parsed, 'phone contacts');
      } catch (err) {
        if (err?.name !== 'AbortError') {
          this.showImportNotice('Unable to read phone contacts on this browser.', 'error');
        }
      }
    });

    // Google Contacts OAuth popup
    this.els.googleBtn?.addEventListener('click', () => {
      closeImportDropdown();
      this.openGoogleContactsPopup();
    });
    window.addEventListener('message', (e) => this.handleGoogleContactsMessage(e));

    // CSV Dialog
    this.els.csvBtn?.addEventListener('click', () => {
      closeImportDropdown();
      if (this.els.csvTextarea) this.els.csvTextarea.value = '';
      this.updateCsvPreview();
      this.els.csvDialog?.showModal();
      this.els.csvTextarea?.focus();
    });
    this.els.csvFileBtn?.addEventListener('click', () => this.els.csvFileInput?.click());
    this.els.csvFileInput?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const text = await file.text();
      if (this.els.csvTextarea) this.els.csvTextarea.value = text;
      this.updateCsvPreview();
      e.target.value = '';
    });
    this.els.csvTextarea?.addEventListener('input', () => this.updateCsvPreview());
    this.els.csvTemplateBtn?.addEventListener('click', () => this.downloadCsvTemplate());
    this.els.csvConfirmBtn?.addEventListener('click', () => {
      const parsed = parseCsvOrTextList(this.els.csvTextarea?.value || '');
      if (parsed.length > 0) {
        this.addImportedContacts(parsed, 'list');
        this.els.csvDialog?.close();
      }
    });

    // Google Dialog
    this.els.googleSearch?.addEventListener('input', () => this.renderGoogleList());
    this.els.googleConfirmBtn?.addEventListener('click', () => {
      const selected = [...this.googleSelectedIndices]
        .map((idx) => this.googleContacts[idx])
        .filter(Boolean);
      if (selected.length > 0) {
        this.addImportedContacts(selected, 'Google Contacts');
        this.els.googleDialog?.close();
      }
    });

    // Generic dialog close buttons
    this.root.querySelectorAll('[data-gs-dialog-close]').forEach((btn) => {
      btn.addEventListener('click', () => {
        btn.closest('dialog')?.close();
      });
    });

    // Sender signature
    this.els.senderInput?.addEventListener('input', (e) => {
      this.state.senderSignature = e.target.value;
      this.saveDraft();
      this.renderCardPreviewOnly();
      if (this.touchedFields.has('senderSignature')) {
        this.refreshValidationDisplay();
      }
    });
    this.els.senderInput?.addEventListener('blur', () => {
      this.touchedFields.add('senderSignature');
      this.refreshValidationDisplay();
    });

    // Shared card note
    this.els.sharedNote?.addEventListener('input', (e) => {
      this.state.sharedNote = e.target.value;
      if (this.els.sharedCount) {
        this.els.sharedCount.textContent = `${this.state.sharedNote.length} / ${this.maxCardLength}`;
      }
      this.saveDraft();
    });

    this.els.insertFirstNameBtn?.addEventListener('click', () => {
      const ta = this.els.sharedNote;
      if (!ta) return;
      const token = '{first_name}';
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      ta.value = `${ta.value.slice(0, start)}${token}${ta.value.slice(end)}`;
      ta.selectionStart = ta.selectionEnd = start + token.length;
      ta.focus();
      this.state.sharedNote = ta.value;
      if (this.els.sharedCount) {
        this.els.sharedCount.textContent = `${this.state.sharedNote.length} / ${this.maxCardLength}`;
      }
      this.saveDraft();
    });

    this.els.applyAllCardsBtn?.addEventListener('click', () => {
      if (this.state.recipients.length === 0) {
        this.showImportNotice('Add friends or gift links first before applying a card message.', 'error');
        return;
      }
      const prevCards = this.state.recipients.map((r) => ({
        clientId: r.clientId,
        cardMessage: r.cardMessage,
        hasCustomCard: r.hasCustomCard,
      }));
      this.state.recipients.forEach((r) => {
        r.cardMessage = this.state.sharedNote;
        r.hasCustomCard = false;
      });
      this.saveDraft();
      this.renderCards();
      this.showUndo(`Applied message to all ${this.state.recipients.length} cards.`, () => {
        prevCards.forEach((p) => {
          const target = this.state.recipients.find((r) => r.clientId === p.clientId);
          if (target) {
            target.cardMessage = p.cardMessage;
            target.hasCustomCard = p.hasCustomCard;
          }
        });
        this.saveDraft();
        this.renderCards();
      });
    });

    // Checkout
    this.els.checkoutBtn?.addEventListener('click', () => this.handleCheckout());
  }

  reserveGiftLinks(count) {
    const startNum = this.state.recipients.length;
    const collapseBulk = count >= 5;
    for (let i = 0; i < count; i++) {
      this.state.recipients.push(
        this.createBlankRecipient({
          name: '',
          mode: 'claim_link',
          deliveryMethod: 'manual_share',
          collapsed: collapseBulk,
          cardMessage: this.state.sharedNote || '',
        })
      );
    }
    if (!this.state.activeCardClientId && this.state.recipients[0]) {
      this.state.activeCardClientId = this.state.recipients[0].clientId;
    }
    this.saveDraft();
    this.renderCatalog();
    this.renderRecipients();
    this.renderCards();
    this.renderSummary();
    this.showImportNotice(
      `Added ${count} gift ${count === 1 ? 'link' : 'links'}. Name friends and write cards now, or personalize each link right after checkout.`,
      'success'
    );
    if (startNum === 0) {
      this.root.querySelector('[data-gs-recipients]')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }

  async importContactFiles(files) {
    const allContacts = [];
    for (const file of files) {
      const text = await file.text();
      const lower = (file.name || '').toLowerCase();
      if (lower.endsWith('.vcf') || /BEGIN:VCARD/i.test(text)) {
        allContacts.push(...parseVCard(text));
      } else {
        allContacts.push(...parseCsvOrTextList(text));
      }
    }
    if (allContacts.length === 0) {
      this.showImportNotice(
        'No contacts were found in that file. Export a .vcf from Contacts or use a CSV with Name and Email columns.',
        'error'
      );
      return;
    }
    this.addImportedContacts(allContacts, 'file');
  }

  addImportedContacts(contacts, sourceLabel) {
    const collapseLarge = contacts.length >= 6;
    let directCount = 0;
    let linkCount = 0;

    for (const c of contacts) {
      const mode = defaultDeliveryModeForContact(c);
      if (mode === 'direct') directCount++;
      else linkCount++;

      const hasEmail = Boolean(c.email && c.email.trim());
      this.state.recipients.push(
        this.createBlankRecipient({
          name: c.name || '',
          email: c.email || '',
          phone: c.phone || '',
          mode,
          deliveryMethod: mode === 'claim_link' && hasEmail ? 'email_auto' : 'manual_share',
          collapsed: collapseLarge,
          cardMessage: c.note || this.state.sharedNote || '',
          hasCustomCard: Boolean(c.note),
          address: {
            address1: c.address?.address1 || '',
            address2: c.address?.address2 || '',
            city: c.address?.city || '',
            province: c.address?.province || '',
            zip: c.address?.zip || '',
            country: c.address?.country || 'US',
          },
        })
      );
    }

    if (!this.state.activeCardClientId && this.state.recipients[0]) {
      this.state.activeCardClientId = this.state.recipients[0].clientId;
    }

    this.saveDraft();
    this.renderCatalog();
    this.renderRecipients();
    this.renderCards();
    this.renderSummary();

    const parts = [];
    if (directCount) parts.push(`${directCount} direct ship`);
    if (linkCount) parts.push(`${linkCount} gift ${linkCount === 1 ? 'link' : 'links'}`);
    this.showImportNotice(
      `Imported ${contacts.length} ${contacts.length === 1 ? 'friend' : 'friends'} from ${sourceLabel} (${parts.join(', ')}).`,
      'success'
    );
  }

  openGoogleContactsPopup() {
    if (!this.apiBaseUrl) {
      this.showImportNotice('Google Contacts import is not configured yet. Use Apple Contacts (.vcf) or CSV import.', 'error');
      return;
    }
    const startUrl = `${this.apiBaseUrl}/api/contacts/google/start?origin=${encodeURIComponent(window.location.origin)}`;
    const width = 520;
    const height = 640;
    const left = window.screenX + (window.outerWidth - width) / 2;
    const top = window.screenY + (window.outerHeight - height) / 2;
    const popup = window.open(
      startUrl,
      'walden_google_contacts',
      `width=${width},height=${height},left=${left},top=${top},resizable=yes,scrollbars=yes`
    );
    if (!popup) {
      this.showImportNotice('Your browser blocked the Google sign-in window. Allow popups for this site and try again.', 'error');
    }
  }

  handleGoogleContactsMessage(event) {
    if (!this.apiBaseUrl) return;
    let expectedOrigin = '';
    try {
      expectedOrigin = new URL(this.apiBaseUrl).origin;
    } catch {
      return;
    }
    if (event.origin !== expectedOrigin) return;
    const data = event.data;
    if (
      !data ||
      (data.type !== 'walden-google-contacts' && data.type !== 'WALDEN_GOOGLE_CONTACTS')
    ) {
      return;
    }

    if (data.error) {
      this.showImportNotice(data.error, 'error');
      return;
    }

    this.googleContacts = Array.isArray(data.contacts) ? data.contacts : [];
    this.googleSelectedIndices = new Set();
    if (this.els.googleSearch) this.els.googleSearch.value = '';
    this.renderGoogleList();
    this.els.googleDialog?.showModal();
    this.els.googleSearch?.focus();
  }

  renderGoogleList() {
    if (!this.els.googleList) return;
    const query = (this.els.googleSearch?.value || '').trim().toLowerCase();
    const filtered = this.googleContacts
      .map((c, idx) => ({ c, idx }))
      .filter(({ c }) => {
        if (!query) return true;
        return [c.name, c.email, c.address?.city, c.address?.province]
          .filter(Boolean)
          .join(' ')
          .toLowerCase()
          .includes(query);
      });

    if (filtered.length === 0) {
      this.els.googleList.innerHTML = `<p class="gs-dialog__hint">No matching contacts found.</p>`;
    } else {
      this.els.googleList.innerHTML = filtered
        .map(({ c, idx }) => {
          const checked = this.googleSelectedIndices.has(idx) ? 'checked' : '';
          const modeLabel =
            defaultDeliveryModeForContact(c) === 'direct'
              ? `Address on file (${escapeHtml(c.address.city)}, ${escapeHtml(c.address.province)})`
              : 'No address — will use Gift Link';
          return `
            <label class="gs-google-item">
              <input type="checkbox" data-google-idx="${idx}" ${checked}>
              <span>
                <span class="gs-google-item__name">${escapeHtml(c.name || c.email || 'Unnamed contact')}</span>
                <span class="gs-google-item__sub">${escapeHtml([c.email, modeLabel].filter(Boolean).join(' · '))}</span>
              </span>
            </label>
          `;
        })
        .join('');

      this.els.googleList.querySelectorAll('[data-google-idx]').forEach((cb) => {
        cb.addEventListener('change', (e) => {
          const idx = Number(e.target.dataset.googleIdx);
          if (e.target.checked) this.googleSelectedIndices.add(idx);
          else this.googleSelectedIndices.delete(idx);
          this.updateGoogleConfirmBtn();
        });
      });
    }
    this.updateGoogleConfirmBtn();
  }

  updateGoogleConfirmBtn() {
    if (!this.els.googleConfirmBtn) return;
    const n = this.googleSelectedIndices.size;
    this.els.googleConfirmBtn.disabled = n === 0;
    this.els.googleConfirmBtn.textContent =
      n > 0 ? `Add ${n} ${n === 1 ? 'Friend' : 'Friends'}` : 'Add Selected Friends';
  }

  updateCsvPreview() {
    const parsed = parseCsvOrTextList(this.els.csvTextarea?.value || '');
    if (this.els.csvConfirmBtn) {
      this.els.csvConfirmBtn.disabled = parsed.length === 0;
      this.els.csvConfirmBtn.textContent =
        parsed.length > 0
          ? `Add ${parsed.length} ${parsed.length === 1 ? 'Friend' : 'Friends'}`
          : 'Add Friends';
    }
    if (!this.els.csvPreview) return;
    if (parsed.length === 0) {
      this.els.csvPreview.textContent = 'Paste names, emails, or CSV rows above to preview.';
      return;
    }
    const direct = parsed.filter((c) => defaultDeliveryModeForContact(c) === 'direct').length;
    const links = parsed.length - direct;
    this.els.csvPreview.textContent = `Ready to add ${parsed.length} ${
      parsed.length === 1 ? 'friend' : 'friends'
    }: ${direct} direct ship, ${links} gift ${links === 1 ? 'link' : 'links'}.`;
  }

  downloadCsvTemplate() {
    const csv = [
      'Name,Email,Street,Apt,City,State,Zip,Country,Note',
      'Alex Rivera,alex@example.com,142 Mercer St,4B,New York,NY,10012,US,"Wishing you calm mornings, Alex."',
      'Maya Lin,maya@studio.co,,,,,,,"Pick your favorite color!"',
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'walden-gift-list-template.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }

  showImportNotice(message, tone = 'success') {
    if (!this.els.importStatus) return;
    this.els.importStatus.textContent = message;
    this.els.importStatus.dataset.tone = tone;
    this.els.importStatus.hidden = false;
  }

  showUndo(message, undoFn) {
    if (!this.els.undoBar || !this.els.undoMessage) return;
    this.undoSnapshot = undoFn;
    this.els.undoMessage.textContent = message;
    this.els.undoBar.hidden = false;
    clearTimeout(this.undoTimer);
    this.undoTimer = setTimeout(() => this.hideUndo(), 10000);
  }

  hideUndo() {
    this.undoSnapshot = null;
    if (this.els.undoBar) this.els.undoBar.hidden = true;
    clearTimeout(this.undoTimer);
  }

  updateClearDraftVisibility() {
    if (!this.els.clearDraftBtn) return;
    const hasDraft =
      this.state.recipients.length > 0 ||
      Boolean(this.state.senderSignature.trim()) ||
      Boolean(this.state.sharedNote.trim());
    this.els.clearDraftBtn.hidden = !hasDraft;
  }

  renderAll() {
    this.els.modeBtns.forEach((btn) => {
      btn.setAttribute('aria-selected', String(btn.dataset.gsMode === this.state.mode));
    });
    if (this.els.senderInput && this.els.senderInput.value !== this.state.senderSignature) {
      this.els.senderInput.value = this.state.senderSignature;
    }
    if (this.els.sharedNote && this.els.sharedNote.value !== this.state.sharedNote) {
      this.els.sharedNote.value = this.state.sharedNote;
    }
    if (this.els.sharedCount) {
      this.els.sharedCount.textContent = `${this.state.sharedNote.length} / ${this.maxCardLength}`;
    }
    this.updateClearDraftVisibility();
    this.renderCatalog();
    this.renderRecipients();
    this.renderCards();
    this.renderSummary();
  }

  addGiftVariant(variantId) {
    const vid = String(variantId || '');
    const entry = this.getVariantEntry(vid);
    if (!entry || !entry.variant.available) return;

    this.selectedVariantByProduct.set(String(entry.product.id), vid);
    this.state.selectedVariantId = vid;

    const rec = this.createBlankRecipient({
      variantId: vid,
      mode: 'claim_link',
      deliveryMethod: 'manual_share',
      collapsed: this.state.recipients.length >= 3,
      cardMessage: this.state.sharedNote || '',
    });
    this.state.recipients.push(rec);
    if (!this.state.activeCardClientId) {
      this.state.activeCardClientId = rec.clientId;
    }

    this.saveDraft();
    this.renderCatalog();
    this.renderRecipients();
    this.renderCards();
    this.renderSummary();
  }

  removeGiftVariant(variantId) {
    const vid = String(variantId || '');
    if (!vid) return;

    // Prefer removing an unnamed, uncustomized claim link first so typed recipient details stay intact
    let idx = -1;
    for (let i = this.state.recipients.length - 1; i >= 0; i--) {
      const r = this.state.recipients[i];
      if (
        String(r.variantId) === vid &&
        r.mode === 'claim_link' &&
        !r.name?.trim() &&
        !r.email?.trim() &&
        !r.hasCustomCard
      ) {
        idx = i;
        break;
      }
    }
    if (idx === -1) {
      for (let i = this.state.recipients.length - 1; i >= 0; i--) {
        if (String(this.state.recipients[i].variantId) === vid) {
          idx = i;
          break;
        }
      }
    }
    if (idx === -1) return;

    const [removed] = this.state.recipients.splice(idx, 1);
    if (this.state.activeCardClientId === removed.clientId) {
      this.state.activeCardClientId = this.state.recipients[0]?.clientId || null;
    }

    this.saveDraft();
    this.renderCatalog();
    this.renderRecipients();
    this.renderCards();
    this.renderSummary();

    const hadPersonalDetails = Boolean(
      removed.name?.trim() ||
        removed.email?.trim() ||
        removed.address?.address1?.trim() ||
        removed.hasCustomCard
    );
    if (hadPersonalDetails) {
      const entry = this.getVariantEntry(removed.variantId);
      this.showUndo(
        `Removed ${removed.name?.trim() || entry?.product.title || `Gift #${idx + 1}`}.`,
        () => {
          this.state.recipients.splice(idx, 0, removed);
          this.saveDraft();
          this.renderCatalog();
          this.renderRecipients();
          this.renderCards();
          this.renderSummary();
        }
      );
    }
  }

  renderCatalog() {
    if (!this.els.catalogGrid) return;

    if (this.els.catalogTitle) {
      this.els.catalogTitle.textContent = 'Select a Gift';
    }
    if (this.els.catalogDesc) {
      this.els.catalogDesc.textContent =
        'Each gift is individually boxed with a printed note card. Add one piece or mix and match — assign recipients and addresses below.';
    }

    if (this.els.applyGiftAllBtn) {
      this.els.applyGiftAllBtn.hidden = true;
    }

    if (this.products.length === 0) {
      this.els.catalogGrid.innerHTML = `
        <div class="gs-empty">
          <p class="gs-empty__title">No curated gifts configured yet</p>
          <p class="gs-empty__desc">Assign a collection in the Shopify Theme Editor under "Walden Gift Studio".</p>
        </div>
      `;
      return;
    }

    const qtyByVariant = new Map();
    const qtyByProduct = new Map();
    for (const r of this.state.recipients) {
      const vid = String(r.variantId || '');
      qtyByVariant.set(vid, (qtyByVariant.get(vid) || 0) + 1);
      const entry = this.getVariantEntry(vid);
      if (entry) {
        const pid = String(entry.product.id);
        qtyByProduct.set(pid, (qtyByProduct.get(pid) || 0) + 1);
      }
    }

    this.els.catalogGrid.innerHTML = this.products
      .map((product) => {
        const pid = String(product.id);
        const rawVariants = product.variants || [];
        const availableVariants = rawVariants.filter((v) => v.available);
        const visibleVariants =
          this.config.hideSoldOutVariants !== false && availableVariants.length > 0
            ? availableVariants
            : rawVariants;
        const savedVid = this.selectedVariantByProduct.get(pid);
        const activeVariant =
          visibleVariants.find((v) => String(v.id) === String(savedVid)) ||
          visibleVariants[0] ||
          rawVariants[0];
        if (activeVariant) {
          this.selectedVariantByProduct.set(pid, String(activeVariant.id));
        }

        const productQty = qtyByProduct.get(pid) || 0;
        const activeVariantQty = activeVariant ? qtyByVariant.get(String(activeVariant.id)) || 0 : 0;
        const hasMultipleVariants =
          visibleVariants.length > 1 &&
          !(visibleVariants.length === 1 && visibleVariants[0].title === 'Default Title');

        const variantsHtml = hasMultipleVariants
          ? `<div class="gs-variants" role="group" aria-label="Options for ${escapeHtml(product.title)}">
              ${visibleVariants
                .map((v) => {
                  const pressed = String(v.id) === String(activeVariant?.id);
                  const disabledAttr = v.available ? '' : 'disabled';
                  return `<button
                    type="button"
                    class="gs-option-btn"
                    aria-pressed="${pressed}"
                    data-gs-pick-variant="${escapeHtml(v.id)}"
                    ${disabledAttr}
                  >${escapeHtml(v.title)}</button>`;
                })
                .join('')}
            </div>`
          : '';

        const statusTag =
          productQty > 0
            ? `<span class="gs-product-tile__tag"><span class="gs-dot gs-dot--cobalt" aria-hidden="true"></span>${productQty} in order</span>`
            : !activeVariant?.available
              ? `<span class="gs-product-tile__tag">Sold out</span>`
              : '';

        const priceFormatted = `${formatMoney(activeVariant?.priceCents || 0, this.currency).replace(/\.00$/, '')} ${this.currency}`;
        const variantSuffix =
          activeVariant?.title && activeVariant.title !== 'Default Title'
            ? ` (${activeVariant.title})`
            : '';

        const actionHtml = !activeVariant?.available
          ? `<button type="button" class="gs-option-btn gs-tile-add-btn" disabled>Sold Out</button>`
          : activeVariantQty > 0
            ? `<div class="gs-tile-stepper" role="group" aria-label="${escapeHtml(product.title)}${escapeHtml(variantSuffix)} quantity">
                <button
                  type="button"
                  class="gs-tile-stepper__btn"
                  data-gs-dec-variant="${escapeHtml(activeVariant.id)}"
                  aria-label="Remove one ${escapeHtml(product.title)}${escapeHtml(variantSuffix)}"
                >−</button>
                <span class="gs-tile-stepper__count">${activeVariantQty} in order</span>
                <button
                  type="button"
                  class="gs-tile-stepper__btn"
                  data-gs-add-variant="${escapeHtml(activeVariant.id)}"
                  aria-label="Add another ${escapeHtml(product.title)}${escapeHtml(variantSuffix)}"
                >+</button>
              </div>`
            : `<button
                type="button"
                class="gs-option-btn gs-tile-add-btn"
                data-gs-add-variant="${escapeHtml(activeVariant.id)}"
              >Add Gift</button>`;

        return `
          <article class="gs-product-tile" role="listitem" data-in-order="${productQty > 0}">
            <div class="gs-product-tile__media">
              ${statusTag}
              ${
                activeVariant?.image || product.image
                  ? `<img class="gs-product-tile__img" src="${escapeHtml(activeVariant?.image || product.image)}" alt="${escapeHtml(product.title)}" loading="lazy">`
                  : ''
              }
            </div>
            <div class="gs-product-tile__info">
              <h3 class="gs-product-tile__title">${escapeHtml(product.title)}</h3>
              <span class="gs-product-tile__price">${escapeHtml(priceFormatted)}</span>
              ${variantsHtml}
              <div class="gs-tile-action">${actionHtml}</div>
            </div>
          </article>
        `;
      })
      .join('');

    this.els.catalogGrid.querySelectorAll('[data-gs-pick-variant]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const vid = btn.dataset.gsPickVariant;
        const entry = this.getVariantEntry(vid);
        if (!vid || !entry) return;
        this.selectedVariantByProduct.set(String(entry.product.id), vid);
        this.state.selectedVariantId = vid;
        this.saveDraft();
        this.renderCatalog();
      });
    });

    this.els.catalogGrid.querySelectorAll('[data-gs-add-variant]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.addGiftVariant(btn.dataset.gsAddVariant);
      });
    });

    this.els.catalogGrid.querySelectorAll('[data-gs-dec-variant]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.removeGiftVariant(btn.dataset.gsDecVariant);
      });
    });
  }

  buildVariantSelectOptions(selectedVariantId) {
    return this.products
      .map((p) => {
        const opts = (p.variants || [])
          .filter((v) => v.available)
          .map((v) => {
            const label =
              v.title && v.title !== 'Default Title'
                ? `${p.title} — ${v.title} (${formatMoney(v.priceCents, this.currency)})`
                : `${p.title} (${formatMoney(v.priceCents, this.currency)})`;
            const sel = String(v.id) === String(selectedVariantId) ? 'selected' : '';
            return `<option value="${escapeHtml(v.id)}" ${sel}>${escapeHtml(label)}</option>`;
          })
          .join('');
        return opts;
      })
      .join('');
  }

  renderRecipients() {
    if (!this.els.recipients) return;

    if (this.state.recipients.length === 0) {
      this.els.recipients.innerHTML = `
        <div class="gs-empty">
          <p class="gs-empty__title">Who are you gifting?</p>
          <p class="gs-empty__desc">Send a single gift to one friend, import from Apple or Google Contacts, or buy multiple gift links to share yourself.</p>
          <div class="gs-empty__actions">
            <button type="button" class="gs-option-btn" data-gs-empty-add>Ship to 1 Friend</button>
            <button type="button" class="gs-option-btn" data-gs-empty-one-link>Send 1 Gift Link</button>
            <button type="button" class="gs-option-btn" data-gs-empty-reserve>Buy 10 Gift Links (15% Off)</button>
          </div>
        </div>
      `;
      this.els.recipients.querySelector('[data-gs-empty-add]')?.addEventListener('click', () => {
        this.els.addFriendBtn?.click();
      });
      this.els.recipients.querySelector('[data-gs-empty-one-link]')?.addEventListener('click', () => {
        this.reserveGiftLinks(1);
      });
      this.els.recipients.querySelector('[data-gs-empty-reserve]')?.addEventListener('click', () => {
        this.reserveGiftLinks(10);
      });
      return;
    }

    const errorsByField = new Map(this.validationErrors.map((e) => [e.field, e.message]));

    this.els.recipients.innerHTML = this.state.recipients
      .map((r, idx) => {
        const entry = this.getVariantEntry(r.variantId);
        const giftLabel = entry
          ? entry.variant.title && entry.variant.title !== 'Default Title'
            ? `${entry.product.title} · ${entry.variant.title}`
            : entry.product.title
          : 'Choose gift';
        const displayName =
          r.name?.trim() ||
          (r.mode === 'claim_link' ? `Gift Link #${idx + 1}` : `Friend #${idx + 1}`);
        const deliveryTag =
          r.mode === 'direct'
            ? `<span class="gs-recipient__tag"><span class="gs-dot gs-dot--green" aria-hidden="true"></span>Direct Ship${r.address?.city ? ` · ${escapeHtml(r.address.city)}` : ''}</span>`
            : `<span class="gs-recipient__tag"><span class="gs-dot gs-dot--cobalt" aria-hidden="true"></span>${r.deliveryMethod === 'email_auto' ? 'Auto-Email Link' : 'Shareable Gift Link'}</span>`;
        const hasRowError = this.validationErrors.some((e) => e.recipientId === r.clientId);
        const canSwap = this.hasMultipleSamePriceVariants(r.variantId);

        const fieldErr = (sub) => {
          const key = `${r.clientId}.${sub}`;
          const msg = this.touchedFields.has(key) || this.touchedFields.has('__all__') ? errorsByField.get(key) : '';
          return msg
            ? `<p class="gs-field-error" id="err-${escapeHtml(key)}">${escapeHtml(msg)}</p>`
            : '';
        };
        const isInvalid = (sub) => {
          const key = `${r.clientId}.${sub}`;
          return (this.touchedFields.has(key) || this.touchedFields.has('__all__')) && errorsByField.has(key)
            ? 'aria-invalid="true"'
            : '';
        };

        return `
          <article
            class="gs-recipient"
            data-recipient-id="${escapeHtml(r.clientId)}"
            data-collapsed="${Boolean(r.collapsed && !hasRowError)}"
            data-has-error="${hasRowError}"
          >
            <header class="gs-recipient__head">
              <div class="gs-recipient__meta">
                <span class="gs-recipient__index">${String(idx + 1).padStart(2, '0')}</span>
                <span class="gs-recipient__name">${escapeHtml(displayName)}</span>
                ${deliveryTag}
                <span class="gs-recipient__tag">${escapeHtml(giftLabel)}</span>
              </div>
              <div class="gs-recipient__controls">
                <button type="button" class="gs-link-btn gs-link-btn--sm" data-gs-toggle-collapse="${escapeHtml(r.clientId)}">
                  ${r.collapsed && !hasRowError ? 'Edit' : 'Collapse'}
                </button>
                <button type="button" class="gs-link-btn gs-link-btn--sm gs-link-btn--danger" data-gs-remove-recipient="${escapeHtml(r.clientId)}">
                  Remove
                </button>
              </div>
            </header>

            <div class="gs-recipient__body">
              <div class="gs-recipient__top-row">
                <div class="gs-tabs" role="group" aria-label="Delivery method for ${escapeHtml(displayName)}">
                  <button
                    type="button"
                    class="gs-tab"
                    aria-pressed="${r.mode === 'direct'}"
                    data-gs-rec-mode="direct"
                    data-rec-id="${escapeHtml(r.clientId)}"
                  >
                    Ship Directly
                  </button>
                  <button
                    type="button"
                    class="gs-tab"
                    aria-pressed="${r.mode === 'claim_link'}"
                    data-gs-rec-mode="claim_link"
                    data-rec-id="${escapeHtml(r.clientId)}"
                  >
                    Send Gift Link
                  </button>
                </div>

                <div class="gs-field" style="min-width: min(100%, 16rem); flex: 1; max-width: 24rem;">
                  <label class="gs-label" for="gift-${escapeHtml(r.clientId)}">Gift</label>
                  <select
                    id="gift-${escapeHtml(r.clientId)}"
                    class="gs-select"
                    data-field="${escapeHtml(r.clientId)}.variantId"
                    data-rec-id="${escapeHtml(r.clientId)}"
                    data-prop="variantId"
                    ${isInvalid('variantId')}
                  >
                    ${this.buildVariantSelectOptions(r.variantId)}
                  </select>
                  ${fieldErr('variantId')}
                </div>
              </div>

              ${
                r.mode === 'direct'
                  ? `<div class="gs-form-rows">
                      <div class="gs-form-grid gs-form-grid--2">
                        <div class="gs-field">
                          <label class="gs-label" for="name-${escapeHtml(r.clientId)}">Full Name</label>
                          <input id="name-${escapeHtml(r.clientId)}" type="text" class="gs-input" autocomplete="name" value="${escapeHtml(r.name)}" data-field="${escapeHtml(r.clientId)}.name" data-rec-id="${escapeHtml(r.clientId)}" data-prop="name" ${isInvalid('name')}>
                          ${fieldErr('name')}
                        </div>
                        <div class="gs-field">
                          <label class="gs-label" for="email-${escapeHtml(r.clientId)}">Email <span class="gs-label__opt">(optional)</span></label>
                          <input id="email-${escapeHtml(r.clientId)}" type="email" inputmode="email" class="gs-input" autocomplete="email" placeholder="For shipping tracking updates" value="${escapeHtml(r.email)}" data-field="${escapeHtml(r.clientId)}.email" data-rec-id="${escapeHtml(r.clientId)}" data-prop="email" ${isInvalid('email')}>
                          ${fieldErr('email')}
                        </div>
                      </div>
                      <div class="gs-form-grid gs-form-grid--address">
                        <div class="gs-field">
                          <label class="gs-label" for="addr1-${escapeHtml(r.clientId)}">Street Address</label>
                          <input id="addr1-${escapeHtml(r.clientId)}" type="text" class="gs-input" autocomplete="street-address" value="${escapeHtml(r.address.address1)}" data-field="${escapeHtml(r.clientId)}.address1" data-rec-id="${escapeHtml(r.clientId)}" data-addr-prop="address1" ${isInvalid('address1')}>
                          ${fieldErr('address1')}
                        </div>
                        <div class="gs-field">
                          <label class="gs-label" for="addr2-${escapeHtml(r.clientId)}">Apt / Suite <span class="gs-label__opt">(optional)</span></label>
                          <input id="addr2-${escapeHtml(r.clientId)}" type="text" class="gs-input" value="${escapeHtml(r.address.address2)}" data-rec-id="${escapeHtml(r.clientId)}" data-addr-prop="address2">
                        </div>
                      </div>
                      <div class="gs-form-grid gs-form-grid--3">
                        <div class="gs-field">
                          <label class="gs-label" for="city-${escapeHtml(r.clientId)}">City</label>
                          <input id="city-${escapeHtml(r.clientId)}" type="text" class="gs-input" autocomplete="address-level2" value="${escapeHtml(r.address.city)}" data-field="${escapeHtml(r.clientId)}.city" data-rec-id="${escapeHtml(r.clientId)}" data-addr-prop="city" ${isInvalid('city')}>
                          ${fieldErr('city')}
                        </div>
                        <div class="gs-field">
                          <label class="gs-label" for="prov-${escapeHtml(r.clientId)}">State / Province</label>
                          <input id="prov-${escapeHtml(r.clientId)}" type="text" class="gs-input" autocomplete="address-level1" value="${escapeHtml(r.address.province)}" data-field="${escapeHtml(r.clientId)}.province" data-rec-id="${escapeHtml(r.clientId)}" data-addr-prop="province" ${isInvalid('province')}>
                          ${fieldErr('province')}
                        </div>
                        <div class="gs-field">
                          <label class="gs-label" for="zip-${escapeHtml(r.clientId)}">Postal Code</label>
                          <input id="zip-${escapeHtml(r.clientId)}" type="text" class="gs-input" autocomplete="postal-code" value="${escapeHtml(r.address.zip)}" data-field="${escapeHtml(r.clientId)}.zip" data-rec-id="${escapeHtml(r.clientId)}" data-addr-prop="zip" ${isInvalid('zip')}>
                          ${fieldErr('zip')}
                        </div>
                      </div>
                    </div>`
                  : `<div class="gs-form-rows">
                      <div class="gs-form-grid gs-form-grid--3">
                        <div class="gs-field">
                          <label class="gs-label" for="name-${escapeHtml(r.clientId)}">Friend's Name <span class="gs-label__opt">(optional)</span></label>
                          <input id="name-${escapeHtml(r.clientId)}" type="text" class="gs-input" placeholder="Or add after checkout" value="${escapeHtml(r.name)}" data-field="${escapeHtml(r.clientId)}.name" data-rec-id="${escapeHtml(r.clientId)}" data-prop="name">
                        </div>
                        <div class="gs-field">
                          <label class="gs-label" for="delivery-${escapeHtml(r.clientId)}">How to Send</label>
                          <select id="delivery-${escapeHtml(r.clientId)}" class="gs-select" data-rec-id="${escapeHtml(r.clientId)}" data-prop="deliveryMethod">
                            <option value="manual_share" ${r.deliveryMethod === 'manual_share' ? 'selected' : ''}>I'll copy or text the link myself</option>
                            <option value="email_auto" ${r.deliveryMethod === 'email_auto' ? 'selected' : ''}>Email link automatically after checkout</option>
                          </select>
                        </div>
                        <div class="gs-field">
                          <label class="gs-label" for="email-${escapeHtml(r.clientId)}">Friend's Email ${r.deliveryMethod === 'email_auto' ? '' : '<span class="gs-label__opt">(optional)</span>'}</label>
                          <input id="email-${escapeHtml(r.clientId)}" type="email" inputmode="email" class="gs-input" placeholder="friend@example.com" value="${escapeHtml(r.email)}" data-field="${escapeHtml(r.clientId)}.email" data-rec-id="${escapeHtml(r.clientId)}" data-prop="email" ${isInvalid('email')}>
                          ${fieldErr('email')}
                        </div>
                      </div>
                      ${
                        canSwap
                          ? `<label class="gs-checkbox-row">
                              <input type="checkbox" data-rec-id="${escapeHtml(r.clientId)}" data-prop="allowVariantSwap" ${r.allowVariantSwap ? 'checked' : ''}>
                              <span>Let friend choose their preferred color or finish (same price)</span>
                            </label>`
                          : ''
                      }
                    </div>`
              }
            </div>
          </article>
        `;
      })
      .join('');

    this.bindRecipientRowEvents();
  }

  bindRecipientRowEvents() {
    this.els.recipients.querySelectorAll('[data-gs-toggle-collapse]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rec = this.state.recipients.find((r) => r.clientId === btn.dataset.gsToggleCollapse);
        if (!rec) return;
        rec.collapsed = !rec.collapsed;
        this.saveDraft();
        this.renderRecipients();
      });
    });

    this.els.recipients.querySelectorAll('[data-gs-remove-recipient]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const id = btn.dataset.gsRemoveRecipient;
        const idx = this.state.recipients.findIndex((r) => r.clientId === id);
        if (idx === -1) return;
        const [removed] = this.state.recipients.splice(idx, 1);
        if (this.state.activeCardClientId === id) {
          this.state.activeCardClientId = this.state.recipients[0]?.clientId || null;
        }
        this.saveDraft();
        this.renderCatalog();
        this.renderRecipients();
        this.renderCards();
        this.renderSummary();
        this.showUndo(`Removed ${removed.name?.trim() || `Gift #${idx + 1}`}.`, () => {
          this.state.recipients.splice(idx, 0, removed);
          this.saveDraft();
          this.renderCatalog();
          this.renderRecipients();
          this.renderCards();
          this.renderSummary();
        });
      });
    });

    this.els.recipients.querySelectorAll('[data-gs-rec-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const rec = this.state.recipients.find((r) => r.clientId === btn.dataset.recId);
        if (!rec) return;
        rec.mode = btn.dataset.gsRecMode;
        this.saveDraft();
        this.renderRecipients();
        this.renderSummary();
      });
    });

    this.els.recipients.querySelectorAll('[data-prop]').forEach((el) => {
      const evt = el.tagName === 'SELECT' || el.type === 'checkbox' ? 'change' : 'input';
      el.addEventListener(evt, () => {
        const rec = this.state.recipients.find((r) => r.clientId === el.dataset.recId);
        if (!rec) return;
        const prop = el.dataset.prop;
        rec[prop] = el.type === 'checkbox' ? el.checked : el.value;
        if (prop === 'variantId') {
          rec.allowVariantSwap = this.hasMultipleSamePriceVariants(rec.variantId);
          this.renderCatalog();
          this.renderRecipients();
        } else if (prop === 'deliveryMethod') {
          this.renderRecipients();
        } else if (prop === 'name') {
          const headName = el.closest('.gs-recipient')?.querySelector('.gs-recipient__name');
          const idx = this.state.recipients.indexOf(rec);
          if (headName) {
            headName.textContent =
              rec.name.trim() ||
              (rec.mode === 'claim_link' ? `Unassigned Gift Link #${idx + 1}` : `Friend #${idx + 1}`);
          }
          this.renderCards();
        }
        this.saveDraft();
        this.renderSummary();
      });
      el.addEventListener('blur', () => {
        if (el.dataset.field) {
          this.touchedFields.add(el.dataset.field);
          this.refreshValidationDisplay();
        }
      });
    });

    this.els.recipients.querySelectorAll('[data-addr-prop]').forEach((el) => {
      el.addEventListener('input', () => {
        const rec = this.state.recipients.find((r) => r.clientId === el.dataset.recId);
        if (!rec) return;
        rec.address[el.dataset.addrProp] = el.value;
        this.saveDraft();
      });
      el.addEventListener('blur', () => {
        if (el.dataset.field) {
          this.touchedFields.add(el.dataset.field);
          this.refreshValidationDisplay();
        }
      });
    });
  }

  renderCards() {
    if (!this.els.cardStudio) return;
    if (this.state.recipients.length === 0) {
      this.els.cardStudio.innerHTML = `<p class="gs-section__desc">Add friends or gift links above to preview and customize their printed Walden cards.</p>`;
      return;
    }

    if (
      !this.state.activeCardClientId ||
      !this.state.recipients.some((r) => r.clientId === this.state.activeCardClientId)
    ) {
      this.state.activeCardClientId = this.state.recipients[0].clientId;
    }

    const active = this.state.recipients.find((r) => r.clientId === this.state.activeCardClientId);
    const activeIdx = this.state.recipients.indexOf(active);

    const tabsHtml = this.state.recipients
      .map((r, idx) => {
        const label = r.name?.trim() || (r.mode === 'claim_link' ? `Gift Link #${idx + 1}` : `Friend #${idx + 1}`);
        const status = !r.cardMessage?.trim()
          ? 'No note'
          : r.hasCustomCard
            ? 'Custom'
            : 'Shared';
        return `
          <button
            type="button"
            class="gs-card-tab"
            aria-selected="${r.clientId === active.clientId}"
            data-gs-card-tab="${escapeHtml(r.clientId)}"
          >
            <span>${escapeHtml(label)}</span>
            <span class="gs-card-tab__status">${escapeHtml(status)}</span>
          </button>
        `;
      })
      .join('');

    const activeName = active.name?.trim() || (active.mode === 'claim_link' ? `Gift Link #${activeIdx + 1}` : `Friend #${activeIdx + 1}`);
    const renderedMsg = interpolateCardMessage(active.cardMessage || '', active.name || '');
    const logoUrl = typeof this.config.logoUrl === 'string' ? this.config.logoUrl.trim() : '';
    const brandHtml = logoUrl
      ? `<img src="${escapeHtml(logoUrl)}" alt="Walden" class="gs-card-preview__logo">`
      : `<span class="gs-card-preview__brand">WALDEN</span>`;

    this.els.cardStudio.innerHTML = `
      <div class="gs-card-tabs" role="tablist" aria-label="Select recipient card">${tabsHtml}</div>
      <div class="gs-card-editor">
        <div class="gs-card-preview" aria-label="Printed gift card preview" data-gs-card-preview>
          ${brandHtml}
          <p class="gs-card-preview__to" data-gs-preview-to>To ${escapeHtml(active.name?.trim() || 'Friend')},</p>
          <p class="gs-card-preview__body ${renderedMsg ? '' : 'gs-card-preview__body--empty'}" data-gs-preview-body>${
            renderedMsg ? escapeHtml(renderedMsg) : 'Your personal note will be printed here.'
          }</p>
          <p class="gs-card-preview__from" data-gs-preview-from>From ${escapeHtml(this.state.senderSignature.trim() || 'Your Name')}</p>
        </div>

        <div class="gs-field">
          <div class="gs-field__head">
            <label for="gs-active-card-note" class="gs-label">Card note for ${escapeHtml(activeName)}</label>
            <span class="gs-meta" data-gs-active-card-count>${renderedMsg.length} / ${this.maxCardLength}</span>
          </div>
          <textarea
            id="gs-active-card-note"
            class="gs-textarea"
            rows="3"
            maxlength="${this.maxCardLength}"
            placeholder="Write a personal note for ${escapeHtml(activeName)}…"
            data-gs-active-card-textarea
          >${escapeHtml(active.cardMessage || '')}</textarea>
        </div>
      </div>
    `;

    this.els.cardStudio.querySelectorAll('[data-gs-card-tab]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.state.activeCardClientId = btn.dataset.gsCardTab;
        this.renderCards();
      });
    });

    const activeTa = this.els.cardStudio.querySelector('[data-gs-active-card-textarea]');
    activeTa?.addEventListener('input', () => {
      active.cardMessage = activeTa.value;
      active.hasCustomCard = true;
      this.saveDraft();
      this.renderCardPreviewOnly();
    });
  }

  renderCardPreviewOnly() {
    const active = this.state.recipients.find((r) => r.clientId === this.state.activeCardClientId);
    if (!active) return;
    const bodyEl = this.els.cardStudio?.querySelector('[data-gs-preview-body]');
    const fromEl = this.els.cardStudio?.querySelector('[data-gs-preview-from]');
    const countEl = this.els.cardStudio?.querySelector('[data-gs-active-card-count]');
    const rendered = interpolateCardMessage(active.cardMessage || '', active.name || '');

    if (bodyEl) {
      bodyEl.textContent = rendered || 'Your personal note will be printed here.';
      bodyEl.classList.toggle('gs-card-preview__body--empty', !rendered);
    }
    if (fromEl) {
      fromEl.textContent = `From ${this.state.senderSignature.trim() || 'Your Name'}`;
    }
    if (countEl) {
      countEl.textContent = `${rendered.length} / ${this.maxCardLength}`;
    }
  }

  computeTotals() {
    let subtotalCents = 0;
    for (const r of this.state.recipients) {
      const entry = this.getVariantEntry(r.variantId);
      if (entry) subtotalCents += entry.variant.priceCents || 0;
    }
    const tierInfo = computeVolumeTier(this.state.recipients.length, this.tiers, subtotalCents);
    return { subtotalCents, ...tierInfo };
  }

  renderSummary() {
    const count = this.state.recipients.length;
    const directCount = this.state.recipients.filter((r) => r.mode === 'direct').length;
    const linkCount = count - directCount;
    const totals = this.computeTotals();

    // Highlight volume tier strip
    this.els.tierNodes.forEach((node) => {
      const min = Number(node.dataset.tierMin);
      node.dataset.active = String(Boolean(totals.activeTier && totals.activeTier.minQty === min));
    });

    if (this.els.tierNudge) {
      if (totals.discountPercent > 0 && totals.nextTier) {
        this.els.tierNudge.innerHTML = `<span class="gs-dot gs-dot--green" aria-hidden="true"></span><span>${totals.discountPercent}% volume savings applied · Add ${totals.neededForNext} for ${totals.nextTier.percent}% off</span>`;
      } else if (totals.discountPercent > 0) {
        this.els.tierNudge.innerHTML = `<span class="gs-dot gs-dot--green" aria-hidden="true"></span><span>${totals.discountPercent}% volume savings applied</span>`;
      } else if (totals.nextTier) {
        this.els.tierNudge.innerHTML = `<span class="gs-dot gs-dot--cobalt" aria-hidden="true"></span><span>Add ${totals.neededForNext} ${totals.neededForNext === 1 ? 'gift' : 'gifts'} to receive ${totals.nextTier.percent}% off</span>`;
      } else {
        this.els.tierNudge.innerHTML = `<span class="gs-dot gs-dot--green" aria-hidden="true"></span><span>Free shipping included on every gift box</span>`;
      }
    }

    if (this.els.summaryItems) {
      if (count === 0) {
        this.els.summaryItems.hidden = true;
        this.els.summaryItems.innerHTML = '';
      } else {
        const grouped = new Map();
        for (const r of this.state.recipients) {
          const vid = String(r.variantId || '');
          const prev = grouped.get(vid);
          if (prev) {
            prev.qty += 1;
          } else {
            grouped.set(vid, { vid, qty: 1, entry: this.getVariantEntry(vid) });
          }
        }
        const itemsHtml = [...grouped.values()]
          .map(({ qty, entry }) => {
            if (!entry) return '';
            const variantLabel =
              entry.variant.title && entry.variant.title !== 'Default Title'
                ? ` · ${entry.variant.title}`
                : '';
            const lineTotal = formatMoney((entry.variant.priceCents || 0) * qty, this.currency).replace(/\.00$/, '');
            return `
              <li class="gs-summary__item">
                <span class="gs-summary__item-name"><span class="gs-summary__item-qty">${qty}×</span>${escapeHtml(entry.product.title)}${escapeHtml(variantLabel)}</span>
                <span class="gs-summary__item-price">${escapeHtml(lineTotal)}</span>
              </li>
            `;
          })
          .join('');
        this.els.summaryItems.innerHTML = `
          ${itemsHtml}
          <li class="gs-summary__item">
            <button type="button" class="gs-link-btn gs-summary__jump" data-gs-jump-recipients>
              Assign recipients &amp; cards ↓
            </button>
          </li>
        `;
        this.els.summaryItems.hidden = false;
        this.els.summaryItems.querySelector('[data-gs-jump-recipients]')?.addEventListener('click', () => {
          this.root.querySelector('[data-gs-step="friends"]')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      }
    }

    if (this.els.summaryCount) {
      this.els.summaryCount.textContent = `${count} ${count === 1 ? 'gift' : 'gifts'}`;
    }
    if (this.els.summaryBreakdown) {
      if (count === 0) {
        this.els.summaryBreakdown.textContent = '—';
      } else {
        const parts = [];
        if (directCount) parts.push(`${directCount} direct ship`);
        if (linkCount) parts.push(`${linkCount} gift ${linkCount === 1 ? 'link' : 'links'}`);
        this.els.summaryBreakdown.textContent = parts.join(' · ');
      }
    }
    if (this.els.summarySubtotal) {
      this.els.summarySubtotal.textContent = formatMoney(totals.subtotalCents, this.currency);
    }
    if (this.els.summaryDiscountRow) {
      this.els.summaryDiscountRow.hidden = totals.discountCents <= 0;
    }
    if (this.els.summaryDiscountLabel) {
      this.els.summaryDiscountLabel.textContent = `Volume savings (${totals.discountPercent}% off)`;
    }
    if (this.els.summaryDiscount) {
      this.els.summaryDiscount.textContent = `-${formatMoney(totals.discountCents, this.currency)}`;
    }
    if (this.els.summaryTotal) {
      this.els.summaryTotal.textContent = formatMoney(totals.totalCents, this.currency);
    }
    if (this.els.checkoutBtn && !this.isSubmitting) {
      this.els.checkoutBtn.textContent =
        count > 0
          ? `Checkout ${count} ${count === 1 ? 'Gift' : 'Gifts'} — ${formatMoney(totals.totalCents, this.currency)}`
          : 'Checkout Gifts';
    }
  }

  refreshValidationDisplay() {
    this.validationErrors = validateBatchForCheckout({
      senderSignature: this.state.senderSignature,
      maxCardLength: this.maxCardLength,
      recipients: this.state.recipients,
    });

    const senderErr = this.validationErrors.find((e) => e.field === 'senderSignature');
    if (this.els.senderError && this.els.senderInput) {
      const show = Boolean(
        senderErr && (this.touchedFields.has('senderSignature') || this.touchedFields.has('__all__'))
      );
      this.els.senderError.textContent = show ? senderErr.message : '';
      this.els.senderError.hidden = !show;
      this.els.senderInput.setAttribute('aria-invalid', String(show));
    }

    if (this.touchedFields.has('__all__')) {
      this.renderRecipients();
      this.renderSummaryErrors();
    }
  }

  renderSummaryErrors(extraError = '') {
    if (!this.els.summaryErrors) return;
    if (!extraError && this.validationErrors.length === 0) {
      this.els.summaryErrors.hidden = true;
      this.els.summaryErrors.innerHTML = '';
      return;
    }

    const items = [];
    if (extraError) {
      items.push(`<li>${escapeHtml(extraError)}</li>`);
    }
    for (const err of this.validationErrors.slice(0, 6)) {
      items.push(
        `<li><button type="button" class="gs-summary__error-link" data-jump-field="${escapeHtml(err.field)}">${escapeHtml(err.message)}</button></li>`
      );
    }
    if (this.validationErrors.length > 6) {
      items.push(`<li>And ${this.validationErrors.length - 6} more items to complete.</li>`);
    }

    this.els.summaryErrors.innerHTML = `
      <strong>Before checkout:</strong>
      <ul class="gs-summary__error-list">${items.join('')}</ul>
    `;
    this.els.summaryErrors.hidden = false;

    this.els.summaryErrors.querySelectorAll('[data-jump-field]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const field = btn.dataset.jumpField;
        if (field === 'senderSignature') {
          this.els.senderInput?.focus();
          this.els.senderInput?.scrollIntoView({ behavior: 'smooth', block: 'center' });
          return;
        }
        const target = this.root.querySelector(`[data-field="${CSS.escape(field)}"]`);
        if (target) {
          target.focus();
          target.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }
      });
    });
  }

  async handleCheckout() {
    if (this.isSubmitting) return;

    this.touchedFields.add('__all__');
    this.refreshValidationDisplay();

    if (this.validationErrors.length > 0) {
      this.renderSummaryErrors();
      return;
    }

    if (!this.apiBaseUrl) {
      this.renderSummaryErrors(
        'Gift service URL is not configured in Theme Editor settings yet. Set "Companion gifting service URL" to enable checkout.'
      );
      return;
    }

    this.isSubmitting = true;
    this.els.checkoutBtn.disabled = true;
    this.els.checkoutBtn.textContent = 'Saving your gift list…';
    this.renderSummaryErrors('');

    try {
      const batchPayload = {
        senderSignature: this.state.senderSignature.trim(),
        recipients: this.state.recipients.map((r) => {
          const entry = this.getVariantEntry(r.variantId);
          const trimmedName = (r.name || '').trim();
          const nameParts = trimmedName.split(/\s+/);
          const firstName = nameParts[0] || '';
          const lastName = nameParts.slice(1).join(' ');
          const rawImage = entry.variant.image || entry.product.image || '';
          const imageUrl = rawImage.startsWith('//') ? `https:${rawImage}` : rawImage;
          const isDirect = r.mode === 'direct';

          return {
            clientId: r.clientId,
            mode: isDirect ? 'DIRECT' : 'CLAIM_LINK',
            name: trimmedName,
            email: (r.email || '').trim(),
            phone: (r.phone || '').trim(),
            productId: String(entry.product.id),
            productHandle: entry.product.handle,
            productTitle: entry.product.title,
            variantId: String(entry.variant.id),
            variantTitle: entry.variant.title !== 'Default Title' ? entry.variant.title : null,
            unitPriceCents: entry.variant.priceCents,
            imageUrl: imageUrl || null,
            allowVariantSwap: !isDirect ? Boolean(r.allowVariantSwap) : false,
            deliveryMethod: !isDirect
              ? r.deliveryMethod === 'email_auto'
                ? 'EMAIL_AUTO'
                : 'MANUAL_SHARE'
              : null,
            cardMessage: interpolateCardMessage(r.cardMessage || '', r.name || ''),
            shippingAddress: isDirect
              ? {
                  firstName,
                  lastName,
                  address1: r.address.address1.trim(),
                  address2: (r.address.address2 || '').trim(),
                  city: r.address.city.trim(),
                  province: r.address.province.trim(),
                  zip: r.address.zip.trim(),
                  country: r.address.country || 'US',
                  phone: (r.phone || '').trim(),
                }
              : null,
          };
        }),
      };

      const batchRes = await fetch(`${this.apiBaseUrl}/api/gift-batches`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(batchPayload),
      });

      if (!batchRes.ok) {
        const errJson = await batchRes.json().catch(() => ({}));
        throw new Error(errJson.error || 'Unable to save your gift list. Please try again.');
      }

      const batchData = await batchRes.json();
      const recipientIdByClient = new Map(
        (batchData.recipients || []).map((r) => [r.clientId, r.recipientId])
      );

      this.els.checkoutBtn.textContent = 'Preparing Shopify checkout…';

      // Remove only prior multi-gift batch lines by line `key` (preserve unrelated items)
      const cartRes = await fetch('/cart.js', { headers: { Accept: 'application/json' } });
      if (cartRes.ok) {
        const currentCart = await cartRes.json();
        const updates = {};
        for (const item of currentCart.items || []) {
          if (item.properties && item.properties._gift_batch_id) {
            updates[item.key] = 0;
          }
        }
        if (Object.keys(updates).length > 0) {
          await fetch('/cart/update.js', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ updates }),
          });
        }
      }

      // Add one distinct cart line per recipient
      const itemsToAdd = this.state.recipients.map((r, idx) => {
        const serverRecipientId = recipientIdByClient.get(r.clientId) || r.clientId;
        const displayName = r.name?.trim() || `Unassigned Gift Link #${idx + 1}`;
        const deliveryDisplay =
          r.mode === 'direct'
            ? `Direct Ship — ${r.address.city.trim()}, ${r.address.province.trim()}`
            : 'Walden Gift Link';
        const hasCard = Boolean((r.cardMessage || '').trim());

        return {
          id: Number(r.variantId),
          quantity: 1,
          properties: {
            'Gift For': displayName,
            Delivery: deliveryDisplay,
            'Gift Card': hasCard
              ? 'Printed card included'
              : r.mode === 'claim_link'
                ? 'Personalize after checkout'
                : 'Included',
            _gift_batch_id: batchData.batchId,
            _gift_recipient_id: serverRecipientId,
            _gift_mode: r.mode,
          },
        };
      });

      const addRes = await fetch('/cart/add.js', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ items: itemsToAdd }),
      });

      if (!addRes.ok) {
        const errBody = await addRes.json().catch(() => ({}));
        throw new Error(
          errBody.description || 'Unable to add one of the selected gifts to your cart. Check availability and try again.'
        );
      }

      await fetch('/cart/update.js', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          attributes: {
            gift_batch_id: batchData.batchId,
          },
        }),
      });

      const checkoutUrl = this.freeShippingCode
        ? `/checkout?discount=${encodeURIComponent(this.freeShippingCode)}`
        : '/checkout';
      window.location.href = checkoutUrl;
    } catch (err) {
      this.isSubmitting = false;
      this.els.checkoutBtn.disabled = false;
      this.renderSummary();
      this.renderSummaryErrors(err?.message || 'Something went wrong while starting checkout. Try again.');
    }
  }
}

document.querySelectorAll('[data-gift-studio]').forEach((root) => {
  new GiftStudioApp(root);
});
