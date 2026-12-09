import { initialProjects } from '../data/portfolioData';

// Permanent Google Sheet published CSV URL
// Updated 2026-12-09: points to the copy of the sheet owned by pubgtast9@gmail.com
// (original sheet's owner Drive storage is full, 103 GB / 15 GB, so it can no longer be edited).
// Copy ID 1xBvYInftbHt_TSNEejiiF4NkFiuV5lHiGXucT9XIpYo, tab gid 1028774210, 40 projects.
export const DEFAULT_SHEET_CSV_URL = 'https://docs.google.com/spreadsheets/d/1xBvYInftbHt_TSNEejiiF4NkFiuV5lHiGXucT9XIpYo/export?format=csv&gid=1028774210';

const LOCAL_STORAGE_CACHE_KEY = 'dear_ekra_sheet_projects_v3';
const CACHE_TTL_MS = 60 * 1000; // 1 minute fresh cache before background revalidation

/**
 * Get the active Google Sheet CSV URL (Environment variable or default)
 */
export function getGoogleSheetUrl() {
  return import.meta.env.VITE_GOOGLE_SHEET_CSV_URL || DEFAULT_SHEET_CSV_URL;
}

/**
 * Lightweight, zero-dependency CSV parser
 * Handles quoted fields, commas, escaped quotes, and multiline values
 */
export function parseCSV(text) {
  const lines = [];
  let currentRow = [];
  let currentField = '';
  let insideQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const nextChar = text[i + 1];

    if (char === '"') {
      if (insideQuotes && nextChar === '"') {
        currentField += '"';
        i++; // Skip escaped quote
      } else {
        insideQuotes = !insideQuotes;
      }
    } else if (char === ',' && !insideQuotes) {
      currentRow.push(currentField.trim());
      currentField = '';
    } else if ((char === '\r' || char === '\n') && !insideQuotes) {
      if (char === '\r' && nextChar === '\n') i++; // Skip \r\n
      currentRow.push(currentField.trim());
      if (currentRow.some(c => c.length > 0)) {
        lines.push(currentRow);
      }
      currentRow = [];
      currentField = '';
    } else {
      currentField += char;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    currentRow.push(currentField.trim());
    if (currentRow.some(c => c.length > 0)) {
      lines.push(currentRow);
    }
  }

  if (lines.length < 2) return [];

  const headers = lines[0].map(h => h.toLowerCase().replace(/[^a-z0-9_]/g, ''));
  const rows = [];

  for (let i = 1; i < lines.length; i++) {
    const values = lines[i];
    const obj = {};
    headers.forEach((h, index) => {
      obj[h] = values[index] !== undefined ? values[index] : '';
    });

    // Flexible field extraction (support short simple sheets)
    const brand = obj.brand || obj.brandname || obj.client || obj.name || '';
    if (!brand && !obj.id) continue; // Skip completely empty rows

    // Skip inactive rows (defaults to active if blank)
    const activeVal = String(obj.active || '').toUpperCase();
    if (activeVal === 'FALSE' || activeVal === 'NO' || activeVal === '0') {
      continue;
    }

    // Match with bundled initial project: exact id first, then brand name
    // (brand-only matching can pick the wrong entry when several projects share a brand)
    const foundInitial = initialProjects.find(p => obj.id && p.id === obj.id)
      || initialProjects.find(p => brand && p.brand.toLowerCase().trim() === brand.toLowerCase().trim());

    const logo = obj.brandlogo || obj.logo || obj.logourl || obj.image || (foundInitial ? foundInitial.brandLogo : '');
    const video = obj.videourl || obj.video || obj.link || obj.reellink || obj.url || (foundInitial ? foundInitial.videoUrl : '');
    const headline = obj.headline || obj.title || obj.caption || (foundInitial ? foundInitial.headline : '');
    const views = obj.viewcount || obj.views || obj.reach || (foundInitial ? foundInitial.viewCount : '');
    const location = obj.location || (foundInitial ? foundInitial.location : 'Dhaka, Bangladesh');

    // Auto-detect brand-only logo: if no video and no headline provided, it's a logo-only partner
    let category = (obj.category || obj.type || (foundInitial ? foundInitial.category : '') || 'other').toLowerCase().trim();
    if (!video && !headline && logo) {
      category = 'brand-only';
    }

    const categoryLabel = obj.categorylabel || (foundInitial ? foundInitial.categoryLabel : '') || category;

    rows.push({
      id: obj.id || foundInitial?.id || `brand-${brand.toLowerCase().replace(/[^a-z0-9]/g, '-') || i}`,
      brand: brand || 'Dear Ekra',
      category: category,
      categoryLabel: categoryLabel,
      headline: headline || (category === 'brand-only' ? '' : `${brand} Collaboration`),
      title: headline || brand || 'Dear Ekra',
      videoUrl: video,
      localVideoUrl: obj.localvideourl || (foundInitial ? foundInitial.localVideoUrl : ''),
      previewSrc: foundInitial?.previewSrc || '',
      videoThumbnail: obj.videothumbnail || obj.thumbnail || (foundInitial ? foundInitial.videoThumbnail : '/thumbnails/intro_video.webp'),
      brandLogo: logo || '/logos/dear_ekra_default.jpg',
      viewCount: views,
      location: location,
      featured: obj.featured !== undefined ? String(obj.featured).toUpperCase() === 'TRUE' : (foundInitial ? foundInitial.featured : false),
      story: obj.story || (foundInitial ? foundInitial.story : ''),
      aspect: 'vertical'
    });
  }

  return rows;
}

/**
 * Fetch portfolio projects from Google Sheets with localStorage caching & fallback
 */
export async function fetchPortfolioProjects() {
  const sheetUrl = getGoogleSheetUrl();

  // If no sheet URL configured, immediately return pre-bundled portfolioData
  if (!sheetUrl) {
    return initialProjects;
  }

  // 1. Check local cache first for instant paint
  let cached = null;
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed.timestamp && Date.now() - parsed.timestamp < CACHE_TTL_MS && Array.isArray(parsed.data)) {
        cached = parsed.data;
      }
    }
  } catch (err) {
    console.warn('Cache read error:', err);
  }

  // If cache is fresh, return cached data
  if (cached && cached.length > 0) {
    return cached;
  }

  // 2. Fetch fresh CSV from Google Sheets
  try {
    const res = await fetch(sheetUrl);
    if (!res.ok) throw new Error(`Google Sheets fetch failed with status ${res.status}`);
    const text = await res.text();
    const parsedRows = parseCSV(text);

    if (parsedRows && parsedRows.length > 0) {
      // Save to localStorage cache
      try {
        localStorage.setItem(LOCAL_STORAGE_CACHE_KEY, JSON.stringify({
          timestamp: Date.now(),
          data: parsedRows
        }));
      } catch {
        // quota exceeded or private mode
      }
      return parsedRows;
    }
  } catch (error) {
    console.warn('Failed to fetch from Google Sheets, using fallback data:', error);
  }

  // Fallback to pre-bundled local data
  return initialProjects;
}

