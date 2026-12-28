// Debug flag - set to false to disable console logging
const DEBUG = true;

// Debug logging wrapper
function debugLog(...args) {
  if (DEBUG) {
    console.log('[Betterment Exporter]', ...args);
  }
}

debugLog('🎯 PDF.JS VERSION: 2025-12-29-16:55 - WITH REAL PDF PROCESSING!');

// Configure PDF.js when it loads
if (typeof window !== 'undefined' && window.pdfjsLib) {
  window.pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('pdf.worker.js');
  debugLog('✅ PDF.js configured with worker');
}

// PDF processing functions (from original code)
async function pdfToTextArray(pdfUrl) {
  const pdfjsLib = window.pdfjsLib;
  
  if (!pdfjsLib) {
    throw new Error('PDF.js library not loaded');
  }

  debugLog('📖 Loading PDF document:', pdfUrl);
  
  const pdf = await pdfjsLib.getDocument(pdfUrl).promise;
  debugLog('📄 PDF loaded, pages:', pdf.numPages);
  
  let lineOffset = 0;
  const textArray = [[]];

  const pages = [];
  for (let i = 0; i < pdf.numPages; i++) {
    pages.push(i);
  }

  await Promise.all(pages.map(async (pageNumber) => {
    const page = await pdf.getPage(pageNumber + 1);
    const textContent = await page.getTextContent();
    
    let lastOffset = 0;
    textContent.items.forEach((item) => {
      const offset = item.transform[5];

      if (offset !== lastOffset) {
        lineOffset++;
        textArray.push([]);
      }

      textArray[lineOffset].push(item.str);
      lastOffset = item.transform[5];
    });
  }));

  debugLog('✅ PDF text extracted, lines:', textArray.length);
  return textArray;
}

// Transaction parsing (simplified from original)
// Transaction parsing based on actual PDF.js structure
function parseBettermentTransactions(textArray) {
  debugLog('🔍 Parsing transactions from', textArray.length, 'lines');
  
  const transactions = [];
  let currentAccount = null;
  let reportDate = new Date();
  let dateFound = false;
  
  debugLog('🔍 DEBUG: Starting date search in textArray with', textArray.length, 'elements');
  
  // Find the report date - look near "Daily Activity Report"
  for (let i = 0; i < Math.min(textArray.length, 30); i++) {
    if (!textArray[i] || !Array.isArray(textArray[i])) {
      debugLog(`🔍 DEBUG: Line ${i} is not an array:`, typeof textArray[i], textArray[i]);
      continue;
    }
    const lineText = textArray[i].join(' ').trim();
    debugLog(`🔍 DEBUG: Line ${i}: "${lineText}"`);
    
    // If we find "Daily Activity Report", check this line and the next few lines for date
    if (lineText.includes('Daily Activity Report')) {
      debugLog(`Found Daily Activity Report at line ${i}, searching nearby lines for date`);
      
      // Check the current line first (in case date is on same line)
      const sameLine = lineText.match(/Daily Activity Report.*?(\d{4}-\d{2}-\d{2})/);
      if (sameLine) {
        const dateStr = sameLine[1];
        const [year, month, day] = dateStr.split('-');
        reportDate = new Date(parseInt(year), parseInt(month) - 1, parseInt(day));
        debugLog('✅ Found report date on same line:', reportDate);
        dateFound = true;
        break;
      }
      
      // Check the next few lines for the date
      for (let j = i + 1; j <= Math.min(textArray.length - 1, i + 5); j++) {
        if (!textArray[j] || !Array.isArray(textArray[j])) {
          debugLog(`🔍 DEBUG: Line ${j} after Daily Activity Report is not an array:`, typeof textArray[j], textArray[j]);
          continue;
        }
        const nextLineText = textArray[j].join(' ').trim();
        debugLog(`🔍 DEBUG: Checking line ${j} after Daily Activity Report: "${nextLineText}"`);
        
        // Look for date in YYYY-MM-DD format
        const dateMatch = nextLineText.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (dateMatch) {
          const [, year, month, day] = dateMatch;
          reportDate = new Date(parseInt(year), parseInt(month) - 1, parseInt(day));
          debugLog('✅ Found report date after Daily Activity Report:', reportDate);
          dateFound = true;
          break;
        } else {
          debugLog(`🔍 DEBUG: Line ${j} "${nextLineText}" did not match date pattern`);
        }
      }
      if (dateFound) break;
    }
    
    // Also try to match date pattern on every line as we go
    const dateMatch = lineText.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (dateMatch) {
      const [, year, month, day] = dateMatch;
      reportDate = new Date(parseInt(year), parseInt(month) - 1, parseInt(day));
      debugLog('✅ Found report date on line', i, ':', reportDate);
      dateFound = true;
      break;
    }
  }
  
  if (!dateFound) {
    debugLog('⚠️ No date found, using current date');
  }
  
  let inTransactionSection = false;
  let awaitingTransactions = false;
  
  debugLog('🔍 Starting transaction parsing...');
  
  textArray.forEach((line, index) => {
    if (!Array.isArray(line)) return;
    
    const lineText = line.join(' ').trim();
    if (!lineText) return;
    
    debugLog(`🔍 Line ${index}: "${lineText}" | inTransactionSection: ${inTransactionSection}, awaitingTransactions: ${awaitingTransactions}, currentAccount: ${currentAccount}`);
    
    // Look for account names (lines ending with "- Automated Investing" OR containing "Investing")
    if (lineText.endsWith('- Automated Investing')) {
      const friendlyName = lineText.replace(/\s*-\s*Automated Investing$/, '').trim();
      currentAccount = friendlyName;
      debugLog('🏦 Found automated investing account:', currentAccount);
      inTransactionSection = false;
      awaitingTransactions = false;
    }
    // Handle Self-Directed Investing accounts
    else if (lineText === 'Self-Directed Investing' || lineText.endsWith('Self-Directed Investing')) {
      currentAccount = lineText.trim();
      debugLog('🏦 Found self-directed investing account:', currentAccount);
      inTransactionSection = false;
      awaitingTransactions = false;
    }
    
    // Look for TRADES section marker
    else if (lineText === 'TRADES') {
      debugLog('📊 Entering TRADES section for account:', currentAccount);
      inTransactionSection = true;
      awaitingTransactions = false;
    }
    
    // Look for transaction header (but don't change account!)
    else if (inTransactionSection && lineText.includes('Ticker') && lineText.includes('Type') && lineText.includes('Price') && lineText.includes('Shares') && lineText.includes('Value')) {
      debugLog('📋 Found transaction header, ready for transactions');
      awaitingTransactions = true;
    }
    
    // Parse transaction lines
    else if (awaitingTransactions && currentAccount) {
      debugLog(`🔍 Trying to parse transaction line: "${lineText}"`);
      
      // Stop if we hit POSITION TRANSFERS or other section markers
      if (lineText === 'POSITION TRANSFERS' || lineText === 'No activity' || lineText.startsWith('Account #')) {
        debugLog('🚫 End of transactions section:', lineText);
        awaitingTransactions = false;
        inTransactionSection = false;
        return;
      }
      
      // Parse transaction: "GBIL   Buy   $100.25   0.258480   $25.91"
      const transactionMatch = lineText.match(/^([A-Z]{2,5})\s+(Buy|Sell)\s+\$(\S+)\s+(\S+)\s+\$(\S+)$/);
      if (transactionMatch) {
        const [, ticker, action, price, shares, value] = transactionMatch;
        debugLog('✅ Matched transaction pattern:', transactionMatch);
        
        transactions.push({
          account: currentAccount,
          date: reportDate,
          description: action,
          ticker: ticker,
          price: parseFloat(price.replace(/,/g, '')),
          quantity: parseFloat(shares.replace(/,/g, '')),
          amount: parseFloat(value.replace(/,/g, ''))
        });
        
        debugLog('📊 Added transaction:', ticker, action, '$' + value, 'for', currentAccount);
      } else {
        debugLog('❌ Line did not match transaction pattern');
      }
    }
  });
  
  debugLog('✅ Parsed', transactions.length, 'transactions across', new Set(transactions.map(t => t.account)).size, 'accounts');
  return { transactions, reportDate };
}

// Convert to CSV
function transactionsToCsv(transactions) {
  debugLog('📊 Converting transactions to CSV:', transactions.length, 'items');
  
  const headers = ['Account', 'Date', 'Transaction_Type', 'Ticker', 'Price', 'Shares', 'Value'];
  const rows = transactions.map((t, index) => {
    debugLog(`📊 Processing transaction ${index}:`, {
      account: t.account,
      date: t.date,
      dateType: typeof t.date,
      dateString: t.date ? t.date.toLocaleDateString('en-US') : 'INVALID DATE',
      description: t.description,
      ticker: t.ticker,
      amount: t.amount
    });
    
    return [
      t.account,
      t.date ? t.date.toLocaleDateString('en-US') : 'INVALID DATE',
      t.description, // Use description property
      t.ticker,      // Use ticker property
      t.price.toFixed(2),
      t.quantity.toFixed(6), // Use quantity property
      t.amount.toFixed(2)    // Use amount property
    ];
  });
  
  const csvContent = [headers, ...rows]
    .map(row => row.map(field => `"${field}"`).join(','))
    .join('\n');
  
  debugLog('📊 Generated CSV content length:', csvContent.length);
  debugLog('📊 First few lines of CSV:', csvContent.split('\n').slice(0, 3));
  
  return csvContent;
}

// Helper function to load all activities by clicking "Load more" button repeatedly
async function loadAllActivities() {
  debugLog('📋 Loading all activities...');
  let clickCount = 0;
  const maxClicks = 100; // Safety limit
  
  while (clickCount < maxClicks) {
    // Look for the "Load more" button
    const buttons = Array.from(document.querySelectorAll('button[data-samba-component="true"]'));
    const loadMoreButton = buttons.find(btn => btn.textContent?.trim() === 'Load more');
    
    if (loadMoreButton && loadMoreButton.offsetParent !== null) { // Check if visible
      debugLog(`📋 Clicking "Load more" button (click ${clickCount + 1})...`);
      loadMoreButton.click();
      clickCount++;
      
      // Wait for new content to load
      await new Promise(resolve => setTimeout(resolve, 500));
    } else {
      debugLog(`📋 No more "Load more" button found. Total clicks: ${clickCount}`);
      break;
    }
  }
  
  if (clickCount >= maxClicks) {
    debugLog(`⚠️ Reached maximum "Load more" clicks (${maxClicks}). Proceeding with available activities.`);
  }
  
  // Wait a bit more for final content to settle
  await new Promise(resolve => setTimeout(resolve, 500));
  debugLog('✅ All activities loaded');
}

function isElementVisible(element) {
  if (!element.isConnected) return false;
  for (let parent = element; parent; parent = parent.parentElement) {
    if (parent.hidden || parent.getAttribute('aria-hidden') === 'true') return false;
    const style = window.getComputedStyle(parent);
    if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') {
      return false;
    }
  }
  return true;
}

function getTradingBlocks() {
  const blockSelector = 'div.bmt-d_flex.bmt-flex-d_column.bmt-gap_space\\.100';
  const blocks = [];
  for (const block of document.querySelectorAll(blockSelector)) {
    const tickerSpan = block.querySelector('span.bmt-textStyle_text100.bmt-c_text\\.weak');
    const tickerMatch = tickerSpan?.textContent?.trim().match(/^([A-Z]{2,5})\s*•/);
    if (!tickerMatch || tickerSpan.closest(blockSelector) !== block) continue;
    if (isElementVisible(block)) blocks.push({ block, ticker: tickerMatch[1] });
  }
  return blocks;
}

function readTradingTransactions(date, account) {
  const transactions = [];
  for (const { block, ticker } of getTradingBlocks()) {
    let sectionType = 'Trade';
    for (let parent = block.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
      const heading = parent.querySelector('.bmt-grid-area_leading-content span.bmt-textStyle_text100');
      if (!heading) continue;
      const text = heading.textContent?.trim().toLowerCase() || '';
      if (text.includes('sales') || text.includes('sell')) {
        sectionType = 'Sell';
      } else if (text.includes('purchases') || text.includes('buy')) {
        sectionType = 'Buy';
      } else if (text.includes('reinvest')) {
        sectionType = 'Reinvest';
      } else if (text.includes('rebalance')) {
        sectionType = 'Rebalance';
      }
      break;
    }

    const values = {};
    for (const row of block.querySelectorAll('div.bmt-d_flex.bmt-jc_space-between')) {
      const spans = row.querySelectorAll('span');
      if (spans.length < 2) continue;
      const label = spans[0].textContent?.trim().toLowerCase();
      values[label] = parseFloat(spans[1].textContent.replace(/[$,]/g, ''));
    }

    // A ticker may render before its numeric fields; do not export a partial flyout.
    if (![values.amount, values.shares, values['share price']].every(Number.isFinite)) {
      return [];
    }

    transactions.push({
      account,
      date,
      description: sectionType,
      ticker,
      price: values['share price'],
      quantity: values.shares,
      amount: values.amount
    });
  }

  return transactions;
}

// Unified activity parsing - processes all activity rows sequentially
function parseAllBettermentActivities(onProgress = () => {}) {
  return new Promise((resolve, reject) => {
    debugLog('🎯 Starting unified activity parsing...');
    loadAllActivities().then(() => {
      const allTransactions = [];
      
      // Get all activity rows
      const activityRows = Array.from(document.querySelectorAll('[data-testid="activity-row"]'));
      debugLog(`🎯 Found ${activityRows.length} total activity rows to process`);
      
      let currentRowIndex = 0;
      let waitStartedAt = 0;

      function waitForDetails(callback, phase) {
        if (Date.now() - waitStartedAt >= 15000) {
          reject(new Error(`Timed out ${phase} activity ${currentRowIndex + 1}/${activityRows.length}. No CSV was downloaded. Please close the flyout and try again.`));
          return;
        }
        setTimeout(callback, 100);
      }
      
      function processNextRow() {
        if (currentRowIndex >= activityRows.length) {
          debugLog(`✅ All ${activityRows.length} activity rows processed. Total transactions: ${allTransactions.length}`);
          resolve(allTransactions);
          return;
        }
        
        const row = activityRows[currentRowIndex];
        const description = row.querySelector('.bmt-grid-area_description')?.textContent ?? row.textContent ?? '';
        const rowText = description.replace(/\s+/g, ' ').trim().toLowerCase();
        
        debugLog(`\n🎯 ===== Processing row ${currentRowIndex + 1}/${activityRows.length} =====`);
        debugLog(`🎯 Row preview: "${rowText.substring(0, 80)}..."`);
        
        // Determine activity type
        let activityType = 'unknown';
        if (/\bdividend reinvestment\b/.test(rowText)) {
          activityType = 'dividend-reinvestment';
        } else if (/\bdividends?\b/.test(rowText)) {
          activityType = 'dividend';
        } else if (rowText.includes('trading activity')) {
          activityType = 'trading';
        } else if (/^(?:[a-z][a-z0-9.-]*\s+)?buy$/.test(rowText)) {
          activityType = 'buy';
        } else if (rowText.includes('advisory fee')) {
          activityType = 'advisory-fee';
        } else if (rowText.includes('securities lending income')) {
          activityType = 'securities-lending-income';
        } else {
          debugLog(`⚠️ Unknown activity type, skipping row ${currentRowIndex + 1}`);
          currentRowIndex++;
          processNextRow();
          return;
        }
        
        debugLog(`🎯 Activity type: ${activityType}`);
        
        // Extract common data (date and account)
        let activityDate = new Date();
        let account = 'Investment Account';
        
        // Extract date
        const dateSpans = row.querySelectorAll('span.bmt-textStyle_text100, span.bmt-textStyle_text50');
        for (const span of dateSpans) {
          const text = span.textContent?.trim() || '';
          const dateMatch = text.match(/^([A-Z][a-z]{2})\s+(\d{1,2}),\s+(\d{4})$/);
          
          if (dateMatch) {
            const monthMap = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };
            const month = monthMap[dateMatch[1]];
            const day = parseInt(dateMatch[2]);
            const year = parseInt(dateMatch[3]);
            activityDate = new Date(year, month, day);
            debugLog(`📅 Extracted date: ${text} → ${activityDate.toDateString()}`);
            break;
          }
        }
        
        // Extract account
        const goalDiv = row.querySelector('.bmt-grid-area_goal');
        if (goalDiv) {
          const accountSpan = goalDiv.querySelector('span.bmt-textStyle_text100');
          if (accountSpan) {
            account = accountSpan.textContent?.trim() || 'Investment Account';
            debugLog(`🏦 Extracted account: "${account}"`);
          }
        }
        
        // Expand the row
        debugLog(`🎯 Expanding row ${currentRowIndex + 1}...`);
        onProgress(`Reading ${activityType} ${currentRowIndex + 1}/${activityRows.length} - ${allTransactions.length} transactions read`);
        waitStartedAt = Date.now();
        const clickEvent = new MouseEvent('click', {
          view: window,
          bubbles: true,
          cancelable: true
        });
        row.dispatchEvent(clickEvent);
        
        // Wait for expansion and parse based on type
        if (activityType === 'dividend-reinvestment') {
          waitForAmountExpansion(activityDate, account, 'Dividend Reinvestment');
        } else if (activityType === 'dividend') {
          waitForDividendExpansion(activityDate, account);
        } else if (activityType === 'trading') {
          waitForTradingExpansion(activityDate, account);
        } else if (activityType === 'buy') {
          waitForAmountExpansion(activityDate, account, 'Buy');
        } else if (activityType === 'advisory-fee') {
          waitForAmountExpansion(activityDate, account, 'Advisory Fee');
        } else if (activityType === 'securities-lending-income') {
          waitForAmountExpansion(activityDate, account, 'Securities Lending Income');
        }
      }
    
    function waitForDividendExpansion(date, account) {
      const detailDivs = Array.from(document.querySelectorAll('div[data-samba-component="true"].bmt-d_flex.bmt-flex-d_row.bmt-jc_space-between'))
        .filter(isElementVisible);
      const dividends = [];
      for (const element of detailDivs) {
        const spans = element.querySelectorAll('span');
        const tickerMatch = spans[0]?.textContent?.trim().match(/^([A-Z]{2,5})\s*•/);
        if (!tickerMatch) continue;
        const amountText = spans[1]?.textContent?.trim() || '';
        dividends.push({
          element,
          ticker: tickerMatch[1],
          amount: parseFloat(amountText.replace(/[$,]/g, ''))
        });
      }

      if (dividends.length > 0 && dividends.every(dividend => Number.isFinite(dividend.amount))) {
        for (const { ticker, amount } of dividends) {
          const existingTransaction = allTransactions.find(t =>
            t.account === account &&
            t.description === 'Dividend' &&
            t.ticker === ticker &&
            t.amount === amount &&
            t.date.toDateString() === date.toDateString()
          );
          if (!existingTransaction) {
            allTransactions.push({
              account,
              date,
              description: 'Dividend',
              ticker,
              price: 0,
              quantity: 0,
              amount
            });
            debugLog(`💰 Added dividend: ${ticker} = $${amount}`);
          }
        }
        closeAndMoveToNext(dividends[0].element);
      } else {
        debugLog(`⏳ Waiting for dividend expansion...`);
        waitForDetails(() => waitForDividendExpansion(date, account), 'reading dividend details for');
      }
    }

    function waitForTradingExpansion(date, account) {
      const transactions = readTradingTransactions(date, account);

      if (transactions.length > 0) {
        for (const transaction of transactions) {
          const existingTransaction = allTransactions.find(t =>
            t.ticker === transaction.ticker &&
            t.amount === transaction.amount &&
            t.description === transaction.description &&
            t.date.toDateString() === date.toDateString()
          );

          if (!existingTransaction) {
            allTransactions.push(transaction);
          }
        }
        debugLog(`📈 Trading expansion complete! Read ${transactions.length} transactions`);
        closeAndMoveToNext(getTradingBlocks()[0].block);
      } else {
        debugLog(`⏳ Waiting for trading expansion...`);
        waitForDetails(() => waitForTradingExpansion(date, account), 'reading trading details for');
      }
    }
    
    function waitForAmountExpansion(date, account, description) {
      const gridDivs = Array.from(document.querySelectorAll('div.bmt-d_grid')).filter(isElementVisible);
      
      let amountElement = null;
      for (const gridDiv of gridDivs) {
        const leadingContent = gridDiv.querySelector('.bmt-grid-area_leading-content span');
        const trailingContent = gridDiv.querySelector('.bmt-grid-area_trailing-content');
        
        if (leadingContent?.textContent?.trim() === 'Amount' && trailingContent) {
          const amountText = trailingContent.querySelector('span')?.textContent?.trim() || '';
          let amount = parseFloat(amountText.replace(/[$,]/g, ''));
          if (!Number.isFinite(amount)) continue;

          let ticker = '';
          let price = 0;
          let quantity = 0;
          if (description === 'Dividend Reinvestment' || description === 'Buy') {
            const title = gridDiv.closest('[role="dialog"]')?.querySelector('h1')?.textContent?.trim() || '';
            const tickerMatch = title.match(description === 'Buy'
              ? /^([A-Z][A-Z0-9.-]*)\s+Buy$/i
              : /^([A-Z][A-Z0-9.-]*)\s+Dividend\s+Reinvestment$/i);
            const shareText = trailingContent.querySelectorAll('span')[1]?.textContent?.trim() || '';
            const shareMatch = shareText.match(/^([\d,]+(?:\.\d+)?)\s+shares?\s+at\s+\$([\d,]+(?:\.\d+)?)\s*\/share$/i);
            if (!tickerMatch || !shareMatch) continue;
            ticker = tickerMatch[1].toUpperCase();
            quantity = parseFloat(shareMatch[1].replace(/,/g, ''));
            price = parseFloat(shareMatch[2].replace(/,/g, ''));
            if (![quantity, price].every(Number.isFinite)) continue;
          }
          
          if (description === 'Advisory Fee' && amount > 0) {
            amount = -amount;
          }
          
          const existingTransaction = allTransactions.find(t =>
            t.account === account &&
            t.description === description &&
            t.ticker === ticker &&
            t.amount === amount &&
            t.date.toDateString() === date.toDateString()
          );
          
          if (!existingTransaction) {
            allTransactions.push({
              account: account,
              date: date,
              description,
              ticker,
              price,
              quantity,
              amount: amount
            });
            debugLog(`Added ${description}: $${amount}`);
          }
          
          amountElement = gridDiv;
          break;
        }
      }
      
      if (amountElement) {
        closeAndMoveToNext(amountElement);
      } else {
        debugLog(`Waiting for ${description} details...`);
        waitForDetails(() => waitForAmountExpansion(date, account, description), `reading ${description.toLowerCase()} details for`);
      }
    }
    
    function closeAndMoveToNext(detailElement) {
      debugLog(`🔍 Looking for Close button...`);
      onProgress(`${allTransactions.length} transactions read - closing activity ${currentRowIndex + 1}/${activityRows.length}`);
      waitStartedAt = Date.now();
      
      let flyout = null;
      let lastCloseAttempt = -Infinity;

      const waitForClose = () => {
        if (flyout && !isElementVisible(flyout)) {
          debugLog(`✅ Row ${currentRowIndex + 1} closed`);
          currentRowIndex++;
          setTimeout(processNextRow, 100);
          return;
        }

        let closeButton;
        for (let parent = flyout || detailElement?.parentElement || document.body; parent; parent = flyout ? null : parent.parentElement) {
          const buttons = parent.matches('button') ? [parent] : Array.from(parent.querySelectorAll('button'));
          closeButton = buttons.find(button =>
            isElementVisible(button) &&
            (button.textContent?.trim() === 'Close' || button.getAttribute('aria-label') === 'Close')
          );
          if (closeButton) {
            // Prefer the nearest shared container over unrelated page-wide Close buttons.
            flyout ||= closeButton.closest('[role="dialog"], dialog, [aria-modal="true"]') ||
              (parent === document.body ? closeButton : parent);
            break;
          }
        }

        if (closeButton && !closeButton.disabled && Date.now() - lastCloseAttempt >= 500) {
          lastCloseAttempt = Date.now();
          closeButton.click();
        }
        waitForDetails(waitForClose, flyout ? 'closing' : 'finding the Close button for');
      };

      // Let the flyout finish mounting before attempting dismissal.
      setTimeout(waitForClose, 100);
    }
    
      // Start processing
      processNextRow();
    }).catch(reject);
  });
}

// NOTE: Old parsing functions removed - now using unified parseAllBettermentActivities() instead
// Previously had: parseBettermentDividends(), parseBettermentTradingActivity(), parseExistingDividends()

// Check if current page is activity page vs PDF page  
function isActivityPage() {
  return window.location.pathname === '/app/activity';
}

// Add download functionality to activity pages
function addDownloadLink() {
  debugLog('📊 Adding download functionality...');
  
  // Check if link already exists to prevent duplicates
  if (downloadLinkAdded || document.querySelector('a[data-betterment-csv-link="true"]')) {
    debugLog('📊 Download link already exists, skipping...');
    return;
  }
  
  // Find a good place to add the download link
  const headerElements = document.querySelectorAll('h1, h2, .page-title, [data-testid*="title"]');
  debugLog('📊 Found', headerElements.length, 'header elements');
  
  if (headerElements.length > 0) {
    debugLog('📊 First header element:', headerElements[0]);
    debugLog('📊 First header text:', headerElements[0].textContent);
    
    // Add all transactions button
    const tradingLink = document.createElement('a');
    tradingLink.textContent = ' [Download Listed Transactions to CSV]';
    tradingLink.href = '#';
    tradingLink.style.cssText = 'color: blue; font-weight: bold; margin-left: 10px; text-decoration: none; padding: 4px 8px; background-color: #e8f0ff; border-radius: 4px; cursor: pointer; font-size: 12px;';
    tradingLink.setAttribute('data-betterment-csv-link', 'true'); // Mark as our link
    
    debugLog('📊 Created download link element');
    
    tradingLink.onclick = async function(e) {
      e.preventDefault();
      if (tradingLink.getAttribute('aria-disabled') === 'true') return;
      tradingLink.setAttribute('aria-disabled', 'true');
      tradingLink.textContent = ' [Loading activities...]';
      tradingLink.style.color = 'orange';

      try {
        const allTransactions = await parseAllBettermentActivities(message => {
          tradingLink.textContent = ` [${message}]`;
        });
        debugLog(`📊 Parsing complete. Total transactions: ${allTransactions.length}`);

        allTransactions.sort((a, b) => a.date - b.date);
        const csvContent = transactionsToCsv(allTransactions);
        const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
        const downloadUrl = URL.createObjectURL(blob);

        const downloadLink = document.createElement('a');
        downloadLink.href = downloadUrl;
        const dateStr = new Date().toISOString().split('T')[0];
        downloadLink.download = `betterment_transactions_${dateStr}.csv`;

        document.body.appendChild(downloadLink);
        downloadLink.click();
        document.body.removeChild(downloadLink);
        URL.revokeObjectURL(downloadUrl);

        const dividendCount = allTransactions.filter(transaction => transaction.description === 'Dividend').length;
        tradingLink.textContent = ` [Download Listed Transactions to CSV] (${dividendCount} dividend transactions exported)`;
        tradingLink.style.color = 'blue';
      } catch (error) {
        console.error('[Betterment Exporter] Activity export failed:', error);
        tradingLink.textContent = ` [Export failed: ${error.message}]`;
        tradingLink.style.color = 'red';
      } finally {
        tradingLink.removeAttribute('aria-disabled');
      }
    };
    
    try {
      headerElements[0].appendChild(tradingLink);
      downloadLinkAdded = true; // Set flag after successful addition
      debugLog('📊 Download link successfully appended to header');
      debugLog('📊 Link parent:', tradingLink.parentNode);
    } catch (error) {
      console.error('❌ Error appending download link:', error);
    }
  } else {
    debugLog('⚠️ No header elements found to attach download link');
  }
}


// Wait for PDF.js to load, then initialize
function initializeWhenReady() {
  // Check if we're on the activity page
  if (isActivityPage()) {
    debugLog('🎯 Activity page detected - waiting for activity list to load...');
    
    let attempts = 0;
    const maxAttempts = 40; // 20 seconds max (40 * 500ms)
    
    // Wait for activity rows to appear before adding the download link
    const waitForActivityList = () => {
      attempts++;
      
      const activityRows = document.querySelectorAll('[data-testid="activity-row"]');
      const separators = document.querySelectorAll('[data-orientation="horizontal"][role="separator"]');
      const headerElements = document.querySelectorAll('h1, h2, .page-title, [data-testid*="title"]');
      
      // Check if the activity list structure is present (rows with separators indicate fully rendered list)
      if (activityRows.length > 0 && separators.length > 0 && headerElements.length > 0) {
        debugLog('✅ Activity list fully loaded with', activityRows.length, 'rows');
        addDownloadLink();
      } else if (attempts >= maxAttempts) {
        debugLog('⚠️ Timeout waiting for activity list, attempting to add button anyway...');
        addDownloadLink();
      } else {
        debugLog('⏳ Waiting for activity list... (rows:', activityRows.length, 'separators:', separators.length, 'headers:', headerElements.length, ')');
        setTimeout(waitForActivityList, 500);
      }
    };
    
    // Start checking after a brief delay
    setTimeout(waitForActivityList, 500);
    return;
  }
  
  // Continue with PDF processing for other pages
  if (typeof window !== 'undefined' && window.pdfjsLib) {
    debugLog('✅ PDF.js is ready, initializing...');
    
    // Configure worker
    window.pdfjsLib.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('pdf.worker.js');
    
    setTimeout(function() {
      debugLog('⏰ Starting PDF processing after 5 second delay...');
      
      const allAnchors = Array.from(document.querySelectorAll('a[href]'));
      debugLog('🔍 Found', allAnchors.length, 'total anchors');
      
      const transactionPdfRe = new RegExp('app/quarterly_statements/\\d+|app/legacy_quarterly_statements/\\d+|app/transaction_documents/\\d+|app/activity_reports/[0-9a-f-]+');
      const pdfAnchors = allAnchors.filter(a => transactionPdfRe.test(a.href));
      
      debugLog('📄 Found', pdfAnchors.length, 'PDF anchors');
      
      if (pdfAnchors.length > 0) {
        pdfAnchors.forEach(function(anchor) {
          const csvLink = document.createElement('a');
          csvLink.textContent = ' [Download CSV]';
          csvLink.href = '#';
          csvLink.style.cssText = 'color: green; font-weight: bold; margin-left: 10px; text-decoration: none; padding: 2px 6px; background-color: #e8f5e8; border-radius: 3px; cursor: pointer;';
          
          csvLink.onclick = async function(e) {
            e.preventDefault();
            
            debugLog('🔄 Processing PDF with PDF.js:', anchor.href);
            csvLink.textContent = ' [Processing...]';
            csvLink.style.color = 'orange';
            
            try {
              const textArray = await pdfToTextArray(anchor.href);
              const { transactions, reportDate } = parseBettermentTransactions(textArray);
              
              let csvContent;
              if (transactions.length === 0) {
                console.warn('⚠️ No transactions found in PDF');
                csvContent = 'Account,Date,Transaction,Portfolio/Fund,Price,Shares,Value\\n';
              } else {
                csvContent = transactionsToCsv(transactions);
              }
              
              const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
              const downloadUrl = URL.createObjectURL(blob);
              
              const downloadLink = document.createElement('a');
              downloadLink.href = downloadUrl;
              // Use reportDate from PDF instead of current date
              const dateStr = reportDate.toISOString().split('T')[0];
              downloadLink.download = `betterment_transactions_${dateStr}.csv`;
              
              document.body.appendChild(downloadLink);
              downloadLink.click();
              document.body.removeChild(downloadLink);
              
              debugLog('✅ CSV download completed with', transactions.length, 'transactions!');
              csvLink.textContent = ' [Download CSV]';
              csvLink.style.color = 'green';
              
            } catch (error) {
              console.error('❌ Error processing PDF:', error);
              csvLink.textContent = ' [Error - Try Again]';
              csvLink.style.color = 'red';
              
              setTimeout(() => {
                csvLink.textContent = ' [Download CSV]';
                csvLink.style.color = 'green';
              }, 3000);
            }
          };
          
          if (anchor.parentNode) {
            anchor.parentNode.insertBefore(csvLink, anchor.nextSibling);
          }
        });
        
        debugLog('✅ PDF.js CSV processing links added!');
      }
    }, 5000);
    
  } else {
    debugLog('⏳ PDF.js not ready yet, waiting...');
    setTimeout(initializeWhenReady, 1000);
  }
}

// Watch for URL changes (SPA navigation)
let lastUrl = location.href;
let downloadLinkAdded = false;

function checkForUrlChange() {
  const currentUrl = location.href;
  if (currentUrl !== lastUrl) {
    debugLog('🔄 URL changed from', lastUrl, 'to', currentUrl);
    lastUrl = currentUrl;
    downloadLinkAdded = false; // Reset flag on navigation
    
    // Re-initialize if we're now on the activity page
    if (isActivityPage()) {
      debugLog('🎯 Navigated to activity page - initializing...');
      initializeWhenReady();
    }
  }
}

// Check for URL changes every 500ms
setInterval(checkForUrlChange, 500);

// Also listen for browser navigation events
window.addEventListener('popstate', () => {
  debugLog('🔄 Browser navigation detected');
  downloadLinkAdded = false;
  checkForUrlChange();
});

// Start initialization
initializeWhenReady();
debugLog('🏁 PDF.js extension initialization started');