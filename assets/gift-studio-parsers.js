/**
 * Pure contact parsing, volume-tier pricing, card interpolation, and validation
 * utilities for Walden Gift Studio. Zero DOM dependencies.
 */

const COUNTRY_NAME_TO_ISO = {
  'united states': 'US',
  'united states of america': 'US',
  usa: 'US',
  'u.s.a.': 'US',
  'u.s.': 'US',
  us: 'US',
  canada: 'CA',
  ca: 'CA',
  'united kingdom': 'GB',
  uk: 'GB',
  gb: 'GB',
  australia: 'AU',
  au: 'AU',
  france: 'FR',
  germany: 'DE',
  japan: 'JP',
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/**
 * Normalize country text to a 2-letter ISO code when recognized.
 * @param {string} raw
 * @returns {string}
 */
export function normalizeCountry(raw) {
  const cleaned = String(raw || '').trim();
  if (!cleaned) return 'US';
  const lookup = COUNTRY_NAME_TO_ISO[cleaned.toLowerCase()];
  if (lookup) return lookup;
  if (/^[A-Za-z]{2}$/.test(cleaned)) return cleaned.toUpperCase();
  return cleaned;
}

/**
 * Decode a vCard quoted-printable UTF-8 value.
 * @param {string} value
 * @returns {string}
 */
function decodeQuotedPrintable(value) {
  const softUnwrapped = value.replace(/=\r?\n/g, '');
  const bytes = [];
  for (let i = 0; i < softUnwrapped.length; i++) {
    if (
      softUnwrapped[i] === '=' &&
      i + 2 < softUnwrapped.length &&
      /^[0-9A-Fa-f]{2}$/.test(softUnwrapped.slice(i + 1, i + 3))
    ) {
      bytes.push(parseInt(softUnwrapped.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(softUnwrapped.charCodeAt(i));
    }
  }
  try {
    return new TextDecoder('utf-8').decode(new Uint8Array(bytes));
  } catch {
    return softUnwrapped;
  }
}

/**
 * Unescape vCard 3.0/4.0 backslash escapes.
 * @param {string} value
 * @returns {string}
 */
function unescapeVCardValue(value) {
  return String(value || '')
    .replace(/\\n/gi, ' ')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

/**
 * Split a vCard structured property on unescaped semicolons.
 * @param {string} raw
 * @returns {string[]}
 */
function splitVCardParts(raw) {
  const parts = [];
  let current = '';
  let escaped = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (escaped) {
      current += '\\' + ch;
      escaped = false;
    } else if (ch === '\\') {
      escaped = true;
    } else if (ch === ';') {
      parts.push(unescapeVCardValue(current));
      current = '';
    } else {
      current += ch;
    }
  }
  parts.push(unescapeVCardValue(current));
  return parts;
}

/**
 * Parse a single or multi-contact Apple/standard `.vcf` vCard string.
 * Supports vCard 2.1, 3.0, and 4.0, folded lines, Apple `item1.` prefixes,
 * and quoted-printable UTF-8 encoding.
 * @param {string} rawText
 * @returns {Array<{name: string, email: string, phone: string, address: null | {address1: string, address2: string, city: string, province: string, zip: string, country: string}, note: string}>}
 */
export function parseVCard(rawText) {
  if (!rawText || typeof rawText !== 'string') return [];

  // Normalize line endings and unfold RFC 6350 folded lines (CRLF + space/tab).
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const unfolded = normalized
    .replace(/=\n(?=[0-9A-Fa-f=])/g, '')
    .replace(/\n[ \t]/g, '');

  const blocks = unfolded.split(/BEGIN:VCARD/i).slice(1);
  const contacts = [];

  for (const block of blocks) {
    const body = block.split(/END:VCARD/i)[0] || '';
    const lines = body.split('\n');

    let fn = '';
    let structuredName = '';
    let email = '';
    let phone = '';
    let bestAddress = null;
    let bestAddressScore = -1;

    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) continue;

      const left = line.slice(0, colonIdx);
      let right = line.slice(colonIdx + 1);

      const paramParts = left.split(';');
      // Strip Apple iCloud item prefixes like `item1.ADR` -> `ADR`.
      const propName = paramParts[0].replace(/^[^.]+\./, '').toUpperCase();
      const paramsUpper = paramParts.slice(1).join(';').toUpperCase();

      if (paramsUpper.includes('QUOTED-PRINTABLE')) {
        right = decodeQuotedPrintable(right);
      }

      if (propName === 'FN' && !fn) {
        fn = unescapeVCardValue(right);
      } else if (propName === 'N' && !structuredName) {
        const [last = '', first = '', middle = ''] = splitVCardParts(right);
        structuredName = [first, middle, last].filter(Boolean).join(' ').trim();
      } else if (propName === 'EMAIL') {
        const cleaned = unescapeVCardValue(right);
        if (cleaned && (!email || paramsUpper.includes('PREF'))) {
          email = cleaned;
        }
      } else if (propName === 'TEL') {
        const cleaned = unescapeVCardValue(right);
        if (cleaned && (!phone || paramsUpper.includes('PREF') || paramsUpper.includes('CELL'))) {
          phone = cleaned;
        }
      } else if (propName === 'ADR') {
        // RFC 6350 ADR: PO Box; Extended (Apt); Street; City; Region/State; Postal; Country
        const [, ext = '', street = '', city = '', region = '', postal = '', country = ''] =
          splitVCardParts(right);
        if (street || city || postal) {
          let score = 0;
          if (street && city && postal) score += 10;
          if (paramsUpper.includes('PREF')) score += 5;
          if (paramsUpper.includes('HOME')) score += 3;
          if (score > bestAddressScore) {
            bestAddressScore = score;
            bestAddress = {
              address1: street,
              address2: ext,
              city,
              province: region,
              zip: postal,
              country: normalizeCountry(country),
            };
          }
        }
      }
    }

    const name = fn || structuredName;
    if (name || email || phone || bestAddress) {
      contacts.push({
        name,
        email,
        phone,
        address: bestAddress,
        note: '',
      });
    }
  }

  return contacts;
}

/**
 * Parse a single RFC-4180 CSV line supporting quoted fields with commas.
 * @param {string} line
 * @returns {string[]}
 */
function parseCsvRow(line) {
  const cells = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        current += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        current += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',' || ch === '\t') {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

const HEADER_ALIASES = {
  name: ['name', 'full name', 'fullname', 'recipient', 'recipient name', 'friend', 'friend name'],
  firstName: ['first name', 'firstname', 'first'],
  lastName: ['last name', 'lastname', 'last'],
  email: ['email', 'email address', 'e-mail'],
  phone: ['phone', 'phone number', 'mobile', 'tel'],
  address1: ['street', 'address', 'address 1', 'address1', 'street address', 'line 1'],
  address2: ['apt', 'suite', 'apt/suite', 'address 2', 'address2', 'unit', 'line 2'],
  city: ['city', 'town'],
  province: ['state', 'province', 'region', 'state/province'],
  zip: ['zip', 'zipcode', 'zip code', 'postal', 'postal code', 'postcode'],
  country: ['country', 'country code'],
  note: ['note', 'card', 'card message', 'gift note', 'gift message', 'message'],
};

/**
 * Match a CSV header row against known column aliases.
 * @param {string[]} row
 * @returns {Record<string, number> | null}
 */
function matchCsvHeaders(row) {
  const mapping = {};
  let matches = 0;
  row.forEach((cell, idx) => {
    const norm = cell.toLowerCase().replace(/[_-]+/g, ' ').trim();
    for (const [key, aliases] of Object.entries(HEADER_ALIASES)) {
      if (aliases.includes(norm) && mapping[key] === undefined) {
        mapping[key] = idx;
        matches++;
        break;
      }
    }
  });
  return matches >= 2 || (matches === 1 && row.length === 1 && mapping.name !== undefined)
    ? mapping
    : null;
}

/**
 * Parse either a structured CSV file or informal pasted friend lines:
 * - Headered CSV (`Name,Email,Street,Apt,City,State,Zip,Country,Note`)
 * - `Alex Rivera <alex@example.com>`
 * - `Alex Rivera, alex@example.com`
 * - `Alex Rivera` or `alex@example.com` (one per line)
 * @param {string} rawText
 */
export function parseCsvOrTextList(rawText) {
  if (!rawText || typeof rawText !== 'string') return [];

  const lines = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);

  if (lines.length === 0) return [];

  const firstRow = parseCsvRow(lines[0]);
  const headerMap = matchCsvHeaders(firstRow);

  if (headerMap) {
    const contacts = [];
    for (let i = 1; i < lines.length; i++) {
      const cells = parseCsvRow(lines[i]);
      const get = (key) => (headerMap[key] !== undefined ? (cells[headerMap[key]] || '').trim() : '');
      const name =
        get('name') || [get('firstName'), get('lastName')].filter(Boolean).join(' ').trim();
      const email = get('email');
      const phone = get('phone');
      const address1 = get('address1');
      const address2 = get('address2');
      const city = get('city');
      const province = get('province');
      const zip = get('zip');
      const country = get('country');
      const note = get('note');

      const hasAddress = Boolean(address1 || city || zip);
      if (name || email || phone || hasAddress) {
        contacts.push({
          name,
          email,
          phone,
          address: hasAddress
            ? {
                address1,
                address2,
                city,
                province,
                zip,
                country: normalizeCountry(country),
              }
            : null,
          note,
        });
      }
    }
    return contacts;
  }

  // Informal line-by-line parsing
  const contacts = [];
  for (const line of lines) {
    const angleMatch = line.match(/^([^<]+)<([^>]+)>$/);
    if (angleMatch) {
      contacts.push({
        name: angleMatch[1].replace(/^["']|["']$/g, '').trim(),
        email: angleMatch[2].trim(),
        phone: '',
        address: null,
        note: '',
      });
      continue;
    }

    const cells = parseCsvRow(line);
    if (cells.length === 1) {
      const val = cells[0];
      if (EMAIL_RE.test(val)) {
        contacts.push({ name: '', email: val, phone: '', address: null, note: '' });
      } else {
        contacts.push({ name: val, email: '', phone: '', address: null, note: '' });
      }
      continue;
    }

    let name = '';
    let email = '';
    let phone = '';
    const leftovers = [];
    for (const cell of cells) {
      if (!email && EMAIL_RE.test(cell)) {
        email = cell;
      } else if (!name) {
        name = cell;
      } else if (!phone && /^[\d+\-().\s]{7,}$/.test(cell)) {
        phone = cell;
      } else {
        leftovers.push(cell);
      }
    }

    let address = null;
    if (leftovers.length >= 3) {
      address = {
        address1: leftovers[0] || '',
        address2: '',
        city: leftovers[1] || '',
        province: leftovers[2] || '',
        zip: leftovers[3] || '',
        country: normalizeCountry(leftovers[4] || 'US'),
      };
    }

    if (name || email || phone || address) {
      contacts.push({ name, email, phone, address, note: '' });
    }
  }

  return contacts;
}

/**
 * Determine smart default delivery mode from a parsed contact.
 * Complete mailing address (street + city + zip) -> 'direct'; otherwise -> 'claim_link'.
 * @param {{address?: {address1?: string, city?: string, zip?: string} | null}} contact
 * @returns {'direct' | 'claim_link'}
 */
export function defaultDeliveryModeForContact(contact) {
  const addr = contact?.address;
  if (addr && addr.address1?.trim() && addr.city?.trim() && addr.zip?.trim()) {
    return 'direct';
  }
  return 'claim_link';
}

/**
 * Calculate active volume discount tier and next threshold.
 * @param {number} count
 * @param {Array<{minQty: number, percent: number}>} tiers
 * @param {number} subtotalCents
 */
export function computeVolumeTier(count, tiers, subtotalCents) {
  const sorted = [...(tiers || [])]
    .filter((t) => Number(t.minQty) > 0 && Number(t.percent) > 0)
    .sort((a, b) => a.minQty - b.minQty);

  let activeTier = null;
  let nextTier = null;

  for (const tier of sorted) {
    if (count >= tier.minQty) {
      activeTier = tier;
    } else if (!nextTier) {
      nextTier = tier;
    }
  }

  const discountPercent = activeTier ? activeTier.percent : 0;
  const discountCents = Math.round((subtotalCents * discountPercent) / 100);
  const totalCents = Math.max(0, subtotalCents - discountCents);
  const neededForNext = nextTier ? Math.max(0, nextTier.minQty - count) : 0;

  return {
    activeTier,
    nextTier,
    discountPercent,
    discountCents,
    totalCents,
    neededForNext,
  };
}

/**
 * Extract the recipient's first name cleanly.
 * @param {string} fullName
 * @returns {string}
 */
export function extractFirstName(fullName) {
  const trimmed = String(fullName || '').trim();
  if (!trimmed) return '';
  return trimmed.split(/\s+/)[0] || '';
}

/**
 * Interpolate `{first_name}` placeholders in a card message template.
 * Uses `"there"` fallback when a recipient slot is unnamed so no raw tokens leak.
 * @param {string} template
 * @param {string} recipientName
 * @returns {string}
 */
export function interpolateCardMessage(template, recipientName) {
  const raw = String(template || '');
  if (!raw) return '';
  const firstName = extractFirstName(recipientName) || 'there';
  return raw.replace(/\{\s*first_name\s*\}/gi, firstName);
}

/**
 * Validate a Gift Studio batch before checkout.
 * Returns an array of `{ field, recipientId, message }` objects (empty when valid).
 * @param {{senderSignature: string, maxCardLength?: number, recipients: Array<any>}} state
 */
export function validateBatchForCheckout(state) {
  const errors = [];
  const maxCardLength = state.maxCardLength || 280;

  if (!state.senderSignature || !state.senderSignature.trim()) {
    errors.push({
      field: 'senderSignature',
      recipientId: null,
      message: 'Add your name in "From" so friends know who sent their gift.',
    });
  }

  if (!Array.isArray(state.recipients) || state.recipients.length === 0) {
    errors.push({
      field: 'recipients',
      recipientId: null,
      message: 'Add at least one friend or reserve gift links before checkout.',
    });
    return errors;
  }

  state.recipients.forEach((r, idx) => {
    const label = r.name?.trim() || `Gift #${idx + 1}`;

    if (!r.variantId) {
      errors.push({
        field: `${r.clientId}.variantId`,
        recipientId: r.clientId,
        message: `Choose a gift for ${label}.`,
      });
    }

    const renderedCard = interpolateCardMessage(r.cardMessage || '', r.name || '');
    if (renderedCard.length > maxCardLength) {
      errors.push({
        field: `${r.clientId}.cardMessage`,
        recipientId: r.clientId,
        message: `Shorten the card message for ${label} to ${maxCardLength} characters or fewer.`,
      });
    }

    if (r.mode === 'direct') {
      if (!r.name?.trim()) {
        errors.push({
          field: `${r.clientId}.name`,
          recipientId: r.clientId,
          message: `Enter the recipient's full name for ${label}.`,
        });
      }
      if (!r.address?.address1?.trim()) {
        errors.push({
          field: `${r.clientId}.address1`,
          recipientId: r.clientId,
          message: `Enter a street address for ${label}, or switch them to Send Gift Link.`,
        });
      }
      if (!r.address?.city?.trim()) {
        errors.push({
          field: `${r.clientId}.city`,
          recipientId: r.clientId,
          message: `Enter a city for ${label}.`,
        });
      }
      if (!r.address?.province?.trim()) {
        errors.push({
          field: `${r.clientId}.province`,
          recipientId: r.clientId,
          message: `Enter a state or province for ${label}.`,
        });
      }
      if (!r.address?.zip?.trim()) {
        errors.push({
          field: `${r.clientId}.zip`,
          recipientId: r.clientId,
          message: `Enter a postal code for ${label}.`,
        });
      }
      if (r.email?.trim() && !EMAIL_RE.test(r.email.trim())) {
        errors.push({
          field: `${r.clientId}.email`,
          recipientId: r.clientId,
          message: `Enter a valid email for ${label}, or leave it blank.`,
        });
      }
    } else if (r.mode === 'claim_link') {
      if (r.deliveryMethod === 'email_auto') {
        if (!r.email?.trim() || !EMAIL_RE.test(r.email.trim())) {
          errors.push({
            field: `${r.clientId}.email`,
            recipientId: r.clientId,
            message: `Enter a valid email to send ${label}'s gift link automatically, or choose "I'll share the link myself".`,
          });
        }
      } else if (r.email?.trim() && !EMAIL_RE.test(r.email.trim())) {
        errors.push({
          field: `${r.clientId}.email`,
          recipientId: r.clientId,
          message: `Enter a valid email for ${label}, or leave it blank.`,
        });
      }
    }
  });

  return errors;
}

export { EMAIL_RE };
