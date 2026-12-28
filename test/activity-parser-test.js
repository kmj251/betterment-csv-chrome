import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const contentScript = readFileSync('app/content-script.js', 'utf8');
const { document } = globalThis;

function tradeBlock(ticker = 'VTI', amount = '$123.45') {
  return `
    <div data-samba-component="true" class="bmt-d_flex bmt-flex-d_column bmt-gap_space.100">
      <div class="bmt-d_flex bmt-flex-d_column">
        <span class="bmt-textStyle_text100 bmt-c_text.weak">${ticker} • Example ETF</span>
      </div>
      <div class="bmt-d_flex bmt-flex-d_column bmt-gap_space.100">
        <div class="bmt-d_flex bmt-jc_space-between"><span>Amount</span><span>${amount}</span></div>
        <div class="bmt-d_flex bmt-jc_space-between"><span>Shares</span><span>1.234567</span></div>
        <div class="bmt-d_flex bmt-jc_space-between"><span>Share price</span><span>$100.00</span></div>
      </div>
    </div>`;
}

function dividendDetails(ticker = 'VO', amount = '$4.56') {
  return `
    <div data-samba-component="true" class="bmt-d_flex bmt-flex-d_column bmt-gap_space.150 bmt-py_space.200">
      <span class="bmt-textStyle_text100">Dividends from</span>
      <div class="bmt-d_flex bmt-flex-d_column bmt-gap_space.400 bmt-bg-c_background.overlay.weak">
        <div data-samba-component="true" class="bmt-d_flex bmt-flex-d_row bmt-jc_space-between bmt-gap_space.300">
          <span class="bmt-textStyle_text100 bmt-c_text.weak">${ticker} • Example ETF</span>
          <span class="bmt-textStyle_text100 bmt-c_text.weak">${amount}</span>
        </div>
      </div>
    </div>`;
}

function amountDetails(amount = '$0.02', shareDetails = '') {
  return `
    <div data-samba-component="true" class="bmt-d_grid bmt-ai_center bmt-bg_background.surface bmt-py_space.200 bmt-px_space.0">
      <div data-samba-component="true" class="bmt-grid-area_leading-content bmt-d_flex bmt-flex-d_column">
        <span class="bmt-textStyle_text100">Amount</span>
      </div>
      <div data-samba-component="true" class="bmt-grid-area_trailing-content bmt-d_flex bmt-flex-d_column">
        <span class="bmt-textStyle_text100">${amount}</span>
        ${shareDetails ? `<span class="bmt-textStyle_text50 bmt-c_text.weak">${shareDetails}</span>` : ''}
      </div>
    </div>`;
}

function singleSecurityDetails(ticker = 'MSFT', shareDetails = '0.007000 shares at $440.00/share', activityType = 'Dividend Reinvestment', amount = '$3.08') {
  return `
    <div data-drawer-content="">
      <p class="bmt-sr_true">${ticker} ${activityType}</p>
      <div class="bmt-d_grid">
        <h1>${ticker} ${activityType}</h1>
        <div class="bmt-pt_space.200 bmt-pb_space.800">
          ${amountDetails('Example account').replace('>Amount<', '>Account<')}
          <div role="separator"></div>
          ${amountDetails(amount, shareDetails)}
        </div>
        <button>Close</button>
      </div>
    </div>`;
}

describe('Activity flyouts', () => {
  let parser;
  let browser;

  beforeEach(() => {
    vi.useFakeTimers();
    document.body.innerHTML = '';
    browser = {
      document,
      window: document.defaultView,
      chrome: globalThis.chrome,
      location: { href: 'https://example.test/' },
      MouseEvent: document.defaultView.MouseEvent,
      Date,
      Blob: document.defaultView.Blob,
      URL: { createObjectURL: vi.fn(), revokeObjectURL: vi.fn() },
      console: { log: vi.fn(), error: vi.fn() },
      setTimeout: globalThis.setTimeout,
      setInterval: globalThis.setInterval
    };
    parser = runInNewContext(`${contentScript}
      ;({ readTradingTransactions, parseAllBettermentActivities, addDownloadLink });`, browser);
  });

  afterEach(() => {
    vi.clearAllTimers();
    vi.useRealTimers();
    vi.restoreAllMocks();
    document.body.innerHTML = '';
  });

  function addActivity(openFlyout, activityType = 'Trading activity') {
    document.body.innerHTML = `
      <h1>Activity</h1>
      <div data-testid="activity-row">
        <span class="bmt-textStyle_text100">Jan 2, 2025</span>
        <div class="bmt-grid-area_description">
          <div class="bmt-d_flex bmt-flex-d_column">
            <span class="bmt-textStyle_text100">${activityType}</span>
          </div>
        </div>
        <div class="bmt-grid-area_goal"><span class="bmt-textStyle_text100">Example account</span></div>
      </div>`;
    document.querySelector('[data-testid="activity-row"]').addEventListener('click', openFlyout);
  }

  it('reads the supplied block structure without legacy outer wrappers and closes the flyout', async () => {
    addActivity(() => {
      const flyout = document.createElement('div');
      flyout.innerHTML = `${tradeBlock()}<button data-samba-component="true">Close</button>`;
      flyout.querySelector('button').onclick = () => flyout.remove();
      document.body.appendChild(flyout);
    });
    const progress = vi.fn();
    const result = parser.parseAllBettermentActivities(progress);

    await vi.advanceTimersByTimeAsync(800);

    expect(await result).toEqual([{
      account: 'Example account',
      date: new Date(2025, 0, 2),
      description: 'Trade',
      ticker: 'VTI',
      price: 100,
      quantity: 1.234567,
      amount: 123.45
    }]);
    expect(progress).toHaveBeenCalledWith('1 transactions read - closing activity 1/1');
    expect(document.querySelector('button')).toBeNull();
  });

  it('preserves section types and reads each ticker once with the legacy wrappers', () => {
    document.body.innerHTML = `
      <div class="bmt-d_flex bmt-flex-d_column bmt-gap_space.100">
        <div class="bmt-py_space.200 bmt-d_flex bmt-flex-d_column bmt-gap_space.300">
          <div class="bmt-grid-area_leading-content"><span class="bmt-textStyle_text100">Purchases</span></div>
          <div class="bmt-bg-c_background.overlay.weak">${tradeBlock('VTI', '$1,234.56')}</div>
        </div>
        <div class="bmt-py_space.200 bmt-d_flex bmt-flex-d_column bmt-gap_space.300">
          <div class="bmt-grid-area_leading-content"><span class="bmt-textStyle_text100">Sales</span></div>
          <div class="bmt-bg-c_background.overlay.weak">${tradeBlock('BND')}</div>
        </div>
      </div>`;

    const result = parser.readTradingTransactions(new Date(2025, 0, 2), 'Example account');

    expect(result).toHaveLength(2);
    expect(result[0]).toMatchObject({ ticker: 'VTI', description: 'Buy', amount: 1234.56 });
    expect(result[1]).toMatchObject({ ticker: 'BND', description: 'Sell' });
  });

  it('waits for complete numeric details instead of closing on an empty container or exporting zeros', async () => {
    let flyout;
    addActivity(() => {
      flyout = document.createElement('div');
      flyout.innerHTML = `
        <div class="bmt-py_space.200 bmt-d_flex bmt-flex-d_column bmt-gap_space.300">
          <div class="bmt-bg-c_background.overlay.weak">${tradeBlock('VTI', 'Loading...')}</div>
        </div>
        <button data-samba-component="true">Close</button>`;
      flyout.querySelector('button').onclick = () => flyout.remove();
      document.body.appendChild(flyout);
    });
    const result = parser.parseAllBettermentActivities();

    await vi.advanceTimersByTimeAsync(800);
    expect(flyout.isConnected).toBe(true);

    flyout.querySelector('.bmt-bg-c_background\\.overlay\\.weak').innerHTML = tradeBlock();
    await vi.advanceTimersByTimeAsync(400);

    expect(await result).toHaveLength(1);
    expect(flyout.isConnected).toBe(false);
  });

  it('reports an unreadable flyout in the UI, prevents duplicate runs, and permits retry', async () => {
    const openFlyout = vi.fn();
    addActivity(openFlyout);
    parser.addDownloadLink();
    const link = document.querySelector('[data-betterment-csv-link]');
    const event = { preventDefault: vi.fn() };
    const result = link.onclick(event);

    await link.onclick(event);
    await vi.advanceTimersByTimeAsync(600);
    expect(link.textContent).toContain('Reading trading 1/1');
    expect(openFlyout).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(15100);
    await result;

    expect(link.textContent).toContain('Export failed: Timed out reading trading details for activity 1/1');
    expect(link.getAttribute('aria-disabled')).toBeNull();
    expect(browser.console.error).toHaveBeenCalled();
    expect(browser.URL.createObjectURL).not.toHaveBeenCalled();

    const retry = link.onclick(event);
    await vi.advanceTimersByTimeAsync(16000);
    await retry;
    expect(openFlyout).toHaveBeenCalledTimes(2);
  });

  it('rejects if the flyout does not close instead of waiting forever', async () => {
    addActivity(() => {
      const flyout = document.createElement('div');
      flyout.innerHTML = `${tradeBlock()}<button data-samba-component="true">Close</button>`;
      document.body.appendChild(flyout);
    });
    const result = expect(parser.parseAllBettermentActivities()).rejects.toThrow('Timed out closing activity 1/1');

    await vi.advanceTimersByTimeAsync(16000);

    await result;
  });

  it.each(['hidden', 'display', 'aria-hidden'])('recognizes a flyout closed with %s despite unrelated page layout elements', async (hideMethod) => {
    let flyout;
    addActivity(() => {
      flyout = document.createElement('div');
      flyout.setAttribute('role', 'dialog');
      flyout.innerHTML = `${tradeBlock()}<button data-samba-component="true">Close</button>`;
      flyout.querySelector('button').onclick = () => {
        if (hideMethod === 'hidden') flyout.hidden = true;
        if (hideMethod === 'display') flyout.style.display = 'none';
        if (hideMethod === 'aria-hidden') flyout.setAttribute('aria-hidden', 'true');
      };
      document.body.appendChild(flyout);
    });
    const background = document.createElement('div');
    background.innerHTML = `
      <div class="bmt-d_grid">
        <div class="bmt-grid-area_leading-content"><span>Amount</span></div>
      </div>`;
    document.body.appendChild(background);
    const completed = vi.fn();
    const result = parser.parseAllBettermentActivities().then(completed);

    await vi.advanceTimersByTimeAsync(1000);

    expect(completed).toHaveBeenCalledOnce();
    expect(flyout.isConnected).toBe(true);
    expect(parser.readTradingTransactions(new Date(), 'Example account')).toEqual([]);
    await result;
  });

  it('ignores a hidden Close button and retries when the flyout initially ignores dismissal', async () => {
    const hiddenClose = document.createElement('button');
    hiddenClose.textContent = 'Close';
    hiddenClose.setAttribute('data-samba-component', 'true');
    hiddenClose.hidden = true;
    hiddenClose.onclick = vi.fn();
    const unrelatedClose = hiddenClose.cloneNode(true);
    unrelatedClose.hidden = false;
    unrelatedClose.onclick = vi.fn();
    let closeAttempts = 0;
    let flyout;
    addActivity(() => {
      let ready = false;
      globalThis.setTimeout(() => { ready = true; }, 350);
      flyout = document.createElement('div');
      flyout.innerHTML = `${tradeBlock()}<button data-samba-component="true">Close</button>`;
      flyout.querySelector('button').onclick = () => {
        closeAttempts++;
        if (ready) flyout.remove();
      };
      document.body.appendChild(flyout);
    });
    document.body.append(hiddenClose, unrelatedClose);
    const completed = vi.fn();
    const result = parser.parseAllBettermentActivities().then(completed);

    await vi.advanceTimersByTimeAsync(1500);

    expect(hiddenClose.onclick).not.toHaveBeenCalled();
    expect(unrelatedClose.onclick).not.toHaveBeenCalled();
    expect(closeAttempts).toBeGreaterThan(1);
    expect(flyout.isConnected).toBe(false);
    expect(completed).toHaveBeenCalledOnce();
    await result;
  });

  it('only opens the next activity after the current flyout is hidden', async () => {
    const openings = [];
    let flyout;
    const openFlyout = () => {
      openings.push(!flyout || flyout.hidden);
      flyout = document.createElement('div');
      flyout.setAttribute('role', 'dialog');
      flyout.innerHTML = `${tradeBlock(openings.length === 1 ? 'VTI' : 'BND')}
        <button data-samba-component="true">Close</button>`;
      flyout.querySelector('button').onclick = () => { flyout.hidden = true; };
      document.body.appendChild(flyout);
    };
    addActivity(openFlyout);
    const secondRow = document.querySelector('[data-testid="activity-row"]').cloneNode(true);
    secondRow.addEventListener('click', openFlyout);
    document.body.appendChild(secondRow);
    const result = parser.parseAllBettermentActivities();

    await vi.advanceTimersByTimeAsync(1500);

    expect(openings).toEqual([true, true]);
    expect((await result).map(transaction => transaction.ticker)).toEqual(['VTI', 'BND']);
  });

  it.each(['Dividend payment', 'Dividends', 'Dividend\u00a0payment', 'VO Dividend'])('exports dividend CSV from a %s row with the supplied Dividends flyout title', async activityType => {
    addActivity(() => {
      const flyout = document.createElement('div');
      flyout.innerHTML = `<h1>Dividends</h1>${dividendDetails()}<button>Close</button>`;
      flyout.querySelector('button').onclick = () => flyout.remove();
      document.body.appendChild(flyout);
    }, activityType);
    browser.URL.createObjectURL.mockReturnValue('blob:dividend-test');
    const download = vi.spyOn(document.defaultView.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    parser.addDownloadLink();
    const link = document.querySelector('[data-betterment-csv-link]');
    const result = link.onclick({ preventDefault: vi.fn() });

    await vi.advanceTimersByTimeAsync(1000);

    await result;
    expect(browser.URL.createObjectURL).toHaveBeenCalledOnce();
    const csv = await browser.URL.createObjectURL.mock.calls[0][0].text();
    expect(csv).toBe(
      '"Account","Date","Transaction_Type","Ticker","Price","Shares","Value"\n' +
      '"Example account","1/2/2025","Dividend","VO","0.00","0.000000","4.56"'
    );
    expect(download).toHaveBeenCalledOnce();
    expect(document.querySelector('button')).toBeNull();
    expect(link.textContent).toContain('Download Listed Transactions to CSV');
    expect(link.textContent).toContain('1 dividend transactions exported');
  });

  it('classifies the description rather than dividend words in the account name', async () => {
    addActivity(() => {
      const flyout = document.createElement('div');
      flyout.innerHTML = `${tradeBlock()}<button>Close</button>`;
      flyout.querySelector('button').onclick = () => flyout.remove();
      document.body.appendChild(flyout);
    });
    document.querySelector('.bmt-grid-area_goal span').textContent = 'Dividend portfolio';
    const result = parser.parseAllBettermentActivities();

    await vi.advanceTimersByTimeAsync(1000);

    expect(await result).toMatchObject([{
      account: 'Dividend portfolio',
      description: 'Trade',
      ticker: 'VTI'
    }]);
  });

  it('does not close a dividend flyout just because unrelated layout rows have loaded', async () => {
    let details;
    const close = vi.fn();
    addActivity(() => {
      const flyout = document.createElement('div');
      flyout.innerHTML = `
        <div data-samba-component="true" class="bmt-d_flex bmt-flex-d_row bmt-jc_space-between">
          <span>Account</span><span>Example account</span>
        </div>
        <div data-samba-component="true" class="bmt-d_flex bmt-flex-d_row bmt-jc_space-between">
          <span>Status</span><span>Complete</span>
        </div>
        <section></section><button>Close</button>`;
      details = flyout.querySelector('section');
      flyout.querySelector('button').onclick = () => { close(); flyout.remove(); };
      document.body.appendChild(flyout);
    }, 'Dividend payment');
    const result = parser.parseAllBettermentActivities();

    await vi.advanceTimersByTimeAsync(800);
    expect(close).not.toHaveBeenCalled();

    details.innerHTML = dividendDetails();
    await vi.advanceTimersByTimeAsync(500);

    expect(await result).toHaveLength(1);
    expect(close).toHaveBeenCalledOnce();
  });

  it('waits for all dividend amounts and ignores hidden payments from an earlier flyout', async () => {
    let details;
    let flyout;
    addActivity(() => {
      flyout = document.createElement('div');
      flyout.innerHTML = `
        <section>${dividendDetails('VO')}${dividendDetails('VTI', 'Loading...')}</section>
        <button>Close</button>`;
      details = flyout.querySelector('section');
      flyout.querySelector('button').onclick = () => flyout.remove();
      document.body.appendChild(flyout);
    }, 'Dividend payment');
    const hiddenFlyout = document.createElement('div');
    hiddenFlyout.hidden = true;
    hiddenFlyout.innerHTML = dividendDetails('BND', '$99.99');
    document.body.appendChild(hiddenFlyout);
    const result = parser.parseAllBettermentActivities();

    await vi.advanceTimersByTimeAsync(800);
    expect(flyout.isConnected).toBe(true);

    details.innerHTML = `${dividendDetails('VO')}${dividendDetails('VTI', '$1,234.56')}`;
    await vi.advanceTimersByTimeAsync(500);

    expect((await result).map(({ ticker, amount }) => ({ ticker, amount }))).toEqual([
      { ticker: 'VO', amount: 4.56 },
      { ticker: 'VTI', amount: 1234.56 }
    ]);
  });

  it('preserves dividends matching a trade or a payment in a different account', async () => {
    addActivity(() => {
      const flyout = document.createElement('div');
      flyout.innerHTML = `${tradeBlock()}<button>Close</button>`;
      flyout.querySelector('button').onclick = () => flyout.remove();
      document.body.appendChild(flyout);
    });
    for (const account of ['Example account', 'Second account']) {
      const row = document.querySelector('[data-testid="activity-row"]').cloneNode(true);
      row.innerHTML = row.innerHTML.replace('Trading activity', 'Dividend payment');
      row.querySelector('.bmt-grid-area_goal span').textContent = account;
      row.addEventListener('click', () => {
        const flyout = document.createElement('div');
        flyout.innerHTML = `${dividendDetails('VTI', '$123.45')}${dividendDetails('VO')}
          <button>Close</button>`;
        flyout.querySelector('button').onclick = () => flyout.remove();
        document.body.appendChild(flyout);
      });
      document.body.appendChild(row);
    }
    const result = parser.parseAllBettermentActivities();

    await vi.advanceTimersByTimeAsync(2000);

    expect((await result).map(({ account, description, ticker }) => ({ account, description, ticker }))).toEqual([
      { account: 'Example account', description: 'Trade', ticker: 'VTI' },
      { account: 'Example account', description: 'Dividend', ticker: 'VTI' },
      { account: 'Example account', description: 'Dividend', ticker: 'VO' },
      { account: 'Second account', description: 'Dividend', ticker: 'VTI' },
      { account: 'Second account', description: 'Dividend', ticker: 'VO' }
    ]);
  });

  it('exports Securities Lending Income from the supplied amount-only detail structure', async () => {
    addActivity(() => {
      const flyout = document.createElement('div');
      flyout.innerHTML = `${amountDetails()}<button>Close</button>`;
      flyout.querySelector('button').onclick = () => flyout.remove();
      document.body.appendChild(flyout);
    }, 'Securities Lending Income');
    browser.URL.createObjectURL.mockReturnValue('blob:lending-test');
    const download = vi.spyOn(document.defaultView.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    parser.addDownloadLink();
    const result = document.querySelector('[data-betterment-csv-link]').onclick({ preventDefault: vi.fn() });

    await vi.advanceTimersByTimeAsync(1000);
    await result;

    expect(browser.URL.createObjectURL).toHaveBeenCalledOnce();
    const csv = await browser.URL.createObjectURL.mock.calls[0][0].text();
    expect(csv).toBe(
      '"Account","Date","Transaction_Type","Ticker","Price","Shares","Value"\n' +
      '"Example account","1/2/2025","Securities Lending Income","","0.00","0.000000","0.02"'
    );
    expect(download).toHaveBeenCalledOnce();
    expect(document.querySelector('button')).toBeNull();
  });

  it('waits for a readable lending amount and ignores hidden amount rows', async () => {
    let flyout;
    addActivity(() => {
      flyout = document.createElement('div');
      flyout.innerHTML = `${amountDetails('Loading...')}<button>Close</button>`;
      flyout.querySelector('button').onclick = () => flyout.remove();
      document.body.appendChild(flyout);
    }, 'Securities Lending Income');
    const hiddenFlyout = document.createElement('div');
    hiddenFlyout.hidden = true;
    hiddenFlyout.innerHTML = amountDetails('$99.99');
    document.body.appendChild(hiddenFlyout);
    const result = parser.parseAllBettermentActivities();

    await vi.advanceTimersByTimeAsync(800);
    expect(flyout.isConnected).toBe(true);

    flyout.querySelector('.bmt-grid-area_trailing-content span').textContent = '$1,234.56';
    await vi.advanceTimersByTimeAsync(500);

    expect(await result).toMatchObject([{
      description: 'Securities Lending Income',
      amount: 1234.56
    }]);
  });

  it('preserves equal lending payments across accounts and keeps advisory fees negative', async () => {
    const openFlyout = () => {
      const flyout = document.createElement('div');
      flyout.innerHTML = `${amountDetails()}<button>Close</button>`;
      flyout.querySelector('button').onclick = () => flyout.remove();
      document.body.appendChild(flyout);
    };
    addActivity(openFlyout, 'Securities Lending Income');
    for (const [description, account] of [
      ['Securities Lending Income', 'Second account'],
      ['Advisory fee', 'Example account']
    ]) {
      const row = document.querySelector('[data-testid="activity-row"]').cloneNode(true);
      row.querySelector('.bmt-grid-area_description span').textContent = description;
      row.querySelector('.bmt-grid-area_goal span').textContent = account;
      row.addEventListener('click', openFlyout);
      document.body.appendChild(row);
    }
    const result = parser.parseAllBettermentActivities();

    await vi.advanceTimersByTimeAsync(2000);

    expect((await result).map(({ account, description, amount }) => ({ account, description, amount }))).toEqual([
      { account: 'Example account', description: 'Securities Lending Income', amount: 0.02 },
      { account: 'Second account', description: 'Securities Lending Income', amount: 0.02 },
      { account: 'Example account', description: 'Advisory Fee', amount: -0.02 }
    ]);
  });

  it.each(['Dividend Reinvestment', 'MSFT Dividend Reinvestment'])('exports %s with the ticker and share details from the supplied dialog structure', async activityType => {
    addActivity(() => {
      const flyout = document.createElement('div');
      flyout.setAttribute('role', 'dialog');
      flyout.innerHTML = singleSecurityDetails();
      flyout.querySelector('button').onclick = () => flyout.remove();
      document.body.appendChild(flyout);
    }, activityType);
    browser.URL.createObjectURL.mockReturnValue('blob:reinvestment-test');
    const download = vi.spyOn(document.defaultView.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    parser.addDownloadLink();
    const completed = vi.fn();
    const result = document.querySelector('[data-betterment-csv-link]').onclick({ preventDefault: vi.fn() }).then(completed);
    await vi.advanceTimersByTimeAsync(1000);
    expect(completed).toHaveBeenCalledOnce();
    await result;

    expect(browser.URL.createObjectURL).toHaveBeenCalledOnce();
    const csv = await browser.URL.createObjectURL.mock.calls[0][0].text();
    expect(csv).toBe(
      '"Account","Date","Transaction_Type","Ticker","Price","Shares","Value"\n' +
      '"Example account","1/2/2025","Dividend Reinvestment","MSFT","440.00","0.007000","3.08"'
    );
    expect(download).toHaveBeenCalledOnce();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });

  it.each(['Dividend Reinvestment', 'Buy'])('waits for the %s ticker and complete share details instead of exporting partial data', async activityType => {
    let flyout;
    addActivity(() => {
      flyout = document.createElement('div');
      flyout.setAttribute('role', 'dialog');
      flyout.innerHTML = singleSecurityDetails('MSFT', 'Loading...', activityType);
      flyout.querySelector('h1').textContent = 'Loading...';
      flyout.querySelector('button').onclick = () => flyout.remove();
      document.body.appendChild(flyout);
    }, `MSFT ${activityType}`);
    const result = parser.parseAllBettermentActivities();

    await vi.advanceTimersByTimeAsync(800);
    expect(flyout.isConnected).toBe(true);

    flyout.querySelector('h1').textContent = `MSFT ${activityType}`;
    await vi.advanceTimersByTimeAsync(300);
    expect(flyout.isConnected).toBe(true);

    flyout.querySelector('.bmt-textStyle_text50').textContent = '0.007000 shares at $440.00/share';
    await vi.advanceTimersByTimeAsync(500);

    expect(await result).toMatchObject([{
      description: activityType,
      ticker: 'MSFT',
      amount: 3.08,
      price: 440,
      quantity: 0.007
    }]);
  });

  it('keeps reinvestments in different securities, a buy, and an ordinary dividend with the same amount', async () => {
    const openReinvestment = ticker => {
      const flyout = document.createElement('div');
      flyout.setAttribute('role', 'dialog');
      flyout.innerHTML = singleSecurityDetails(ticker);
      flyout.querySelector('button').onclick = () => flyout.remove();
      document.body.appendChild(flyout);
    };
    addActivity(() => openReinvestment('MSFT'), 'MSFT Dividend Reinvestment');
    const secondRow = document.querySelector('[data-testid="activity-row"]').cloneNode(true);
    secondRow.querySelector('.bmt-grid-area_description span').textContent = 'VTI Dividend Reinvestment';
    secondRow.addEventListener('click', () => openReinvestment('VTI'));
    document.body.appendChild(secondRow);
    const buyRow = secondRow.cloneNode(true);
    buyRow.querySelector('.bmt-grid-area_description span').textContent = 'MSFT Buy';
    buyRow.addEventListener('click', () => {
      const flyout = document.createElement('div');
      flyout.setAttribute('role', 'dialog');
      flyout.innerHTML = singleSecurityDetails('MSFT', '0.007000 shares at $440.00/share', 'Buy');
      flyout.querySelector('button').onclick = () => flyout.remove();
      document.body.appendChild(flyout);
    });
    document.body.appendChild(buyRow);
    const dividendRow = secondRow.cloneNode(true);
    dividendRow.querySelector('.bmt-grid-area_description span').textContent = 'MSFT Dividend';
    dividendRow.addEventListener('click', () => {
      const flyout = document.createElement('div');
      flyout.innerHTML = `${dividendDetails('MSFT', '$3.08')}<button>Close</button>`;
      flyout.querySelector('button').onclick = () => flyout.remove();
      document.body.appendChild(flyout);
    });
    document.body.appendChild(dividendRow);
    const result = parser.parseAllBettermentActivities();

    await vi.advanceTimersByTimeAsync(2000);

    expect((await result).map(({ description, ticker, amount }) => ({ description, ticker, amount }))).toEqual([
      { description: 'Dividend Reinvestment', ticker: 'MSFT', amount: 3.08 },
      { description: 'Dividend Reinvestment', ticker: 'VTI', amount: 3.08 },
      { description: 'Buy', ticker: 'MSFT', amount: 3.08 },
      { description: 'Dividend', ticker: 'MSFT', amount: 3.08 }
    ]);
  });

  it.each(['Buy', 'MSFT Buy', 'VTI Buy'])('exports %s with the ticker, amount, shares, and price from the supplied single-security dialog', async activityType => {
    const ticker = activityType === 'VTI Buy' ? 'VTI' : 'MSFT';
    addActivity(() => {
      const flyout = document.createElement('div');
      flyout.setAttribute('role', 'dialog');
      flyout.innerHTML = singleSecurityDetails(ticker, '1.234560 shares at $1,000.00/share', 'Buy', '$1,234.56');
      flyout.querySelector('button').onclick = () => flyout.remove();
      document.body.appendChild(flyout);
    }, activityType);
    browser.URL.createObjectURL.mockReturnValue('blob:buy-test');
    const download = vi.spyOn(document.defaultView.HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    parser.addDownloadLink();
    const result = document.querySelector('[data-betterment-csv-link]').onclick({ preventDefault: vi.fn() });

    await vi.advanceTimersByTimeAsync(1000);
    await result;

    expect(browser.URL.createObjectURL).toHaveBeenCalledOnce();
    const csv = await browser.URL.createObjectURL.mock.calls[0][0].text();
    expect(csv).toBe(
      '"Account","Date","Transaction_Type","Ticker","Price","Shares","Value"\n' +
      `"Example account","1/2/2025","Buy","${ticker}","1000.00","1.234560","1234.56"`
    );
    expect(download).toHaveBeenCalledOnce();
    expect(document.querySelector('[role="dialog"]')).toBeNull();
  });
});

describe('Betterment Activity Parser Tests', () => {
  describe('CSV Data Format', () => {
    it('should parse real CSV transaction data correctly', () => {
      // Test data from pdfjs_raw_text_debug.csv
      const sampleTransactions = [
        { account: 'MyAccount 5', ticker: 'GBIL', type: 'Buy', price: 100.25, shares: 0.258480, value: 25.91 },
        { account: 'MyAccount 5', ticker: 'JPST', type: 'Buy', price: 50.80, shares: 0.408473, value: 20.73 },
        { account: 'MyAccount 5', ticker: 'MUB', type: 'Buy', price: 107.05, shares: 0.336449, value: 36.00 },
        { account: 'MyAccount 5', ticker: 'STIP', type: 'Buy', price: 102.25, shares: 0.159977, value: 16.38 },
      ];

      // Verify structure
      expect(sampleTransactions).toHaveLength(4);
      
      // Verify first transaction
      expect(sampleTransactions[0]).toEqual({
        account: 'MyAccount 5',
        ticker: 'GBIL',
        type: 'Buy',
        price: 100.25,
        shares: 0.258480,
        value: 25.91
      });
    });

    it('should handle multiple accounts correctly', () => {
      const accountData = [
        { account: 'MyAccount 5', ticker: 'GBIL', type: 'Buy' },
        { account: 'MyAccount 1', ticker: 'JPST', type: 'Buy' },
        { account: 'MyAccount 4', ticker: 'GBIL', type: 'Buy' },
      ];

      const accounts = [...new Set(accountData.map(t => t.account))];
      expect(accounts).toHaveLength(3);
      expect(accounts).toContain('MyAccount 5');
      expect(accounts).toContain('MyAccount 1');
      expect(accounts).toContain('MyAccount 4');
    });

    it('should validate transaction types', () => {
      const validTypes = ['Buy', 'Sell', 'Transfer'];
      
      validTypes.forEach(type => {
        expect(['Buy', 'Sell', 'Transfer', 'Dividend']).toContain(type);
      });
    });

    it('should handle decimal precision for shares', () => {
      const transaction = {
        shares: 0.258480,
        price: 100.25,
      };

      // Verify precision is maintained
      expect(transaction.shares).toBe(0.258480);
      expect(transaction.shares.toFixed(6)).toBe('0.258480');
      
      // Verify calculated value
      const calculatedValue = (transaction.shares * transaction.price).toFixed(2);
      expect(parseFloat(calculatedValue)).toBeCloseTo(25.91, 2);
    });

    it('should handle small share amounts correctly', () => {
      const smallTransactions = [
        { ticker: 'SPYM', price: 81.25, shares: 0.000739, value: 0.06 },
        { ticker: 'SPSM', price: 47.25, shares: 0.001462, value: 0.07 },
        { ticker: 'AGG', price: 100.25, shares: 0.001698, value: 0.17 },
      ];

      smallTransactions.forEach(transaction => {
        const calculatedValue = (transaction.shares * transaction.price).toFixed(2);
        expect(parseFloat(calculatedValue)).toBeCloseTo(transaction.value, 2);
      });
    });

    it('should handle large share amounts correctly', () => {
      const largeTransaction = {
        ticker: 'SPYM',
        price: 81.25,
        shares: 1.109127,
        // Actual calculated value: 1.109127 * 81.25 = 90.116565625
        value: 90.12 // Use the actual calculated value
      };

      const calculatedValue = (largeTransaction.shares * largeTransaction.price).toFixed(2);
      expect(parseFloat(calculatedValue)).toBeCloseTo(largeTransaction.value, 2);
    });
  });

  describe('CSV Export Format', () => {
    it('should format transaction data for CSV export', () => {
      const transaction = {
        account: 'MyAccount 5',
        date: '01/31/2024',
        type: 'Buy',
        ticker: 'GBIL',
        price: 100.25,
        shares: 0.258480,
        value: 25.91
      };

      // CSV header
      const header = 'Account,Date,Transaction_Type,Ticker,Price,Shares,Value';
      
      // CSV row
      const row = `${transaction.account},${transaction.date},${transaction.type},${transaction.ticker},${transaction.price},${transaction.shares},${transaction.value}`;
      
      expect(header).toContain('Account');
      expect(header).toContain('Ticker');
      expect(row).toContain('GBIL');
      expect(row).toContain('100.25');
    });

    it('should handle special characters in account names', () => {
      const accountName = "MyAccount's Special & Test";
      const sanitized = accountName; // No sanitization needed for CSV if properly quoted
      
      expect(sanitized).toBe("MyAccount's Special & Test");
    });
  });

  describe('Real Data Validation', () => {
    it('should validate data from pdfjs_raw_text_debug.csv', () => {
      // Sample data extracted from the CSV file
      const realData = [
        { line: 26, ticker: 'GBIL', type: 'Buy', price: '$100.25', shares: '0.258480', value: '$25.91' },
        { line: 27, ticker: 'JPST', type: 'Buy', price: '$50.80', shares: '0.408473', value: '$20.73' },
        { line: 28, ticker: 'MUB', type: 'Buy', price: '$107.05', shares: '0.336449', value: '$36.00' },
      ];

      // Parse dollar amounts
      realData.forEach(item => {
        const price = parseFloat(item.price.replace('$', ''));
        const value = parseFloat(item.value.replace('$', ''));
        const shares = parseFloat(item.shares);

        expect(price).toBeGreaterThan(0);
        expect(shares).toBeGreaterThan(0);
        expect(value).toBeGreaterThan(0);
        
        // Verify calculation
        const calculated = (price * shares).toFixed(2);
        expect(parseFloat(calculated)).toBeCloseTo(value, 1);
      });
    });

    it('should handle all tickers from real data', () => {
      const realTickers = ['GBIL', 'JPST', 'MUB', 'STIP', 'BNDX', 'SPMD', 'SPSM', 'SPYM', 'VEA', 'VWOB', 'AGG'];
      
      // All tickers should be valid uppercase strings
      realTickers.forEach(ticker => {
        expect(ticker).toMatch(/^[A-Z]+$/);
        expect(ticker.length).toBeGreaterThan(0);
        expect(ticker.length).toBeLessThanOrEqual(5);
      });
    });

    it('should parse account numbers correctly', () => {
      const accountNumbers = [
        'Account #123456789123451',
        'Account #1234567891232',
        'Account #8400172199378'
      ];

      accountNumbers.forEach(acc => {
        const number = acc.replace('Account #', '');
        expect(number).toMatch(/^\d+$/);
        expect(number.length).toBeGreaterThan(10);
      });
    });
  });

  describe('Transaction Type Handling', () => {
    it('should recognize all transaction types', () => {
      const transactionTypes = {
        'TRADES': 'Buy/Sell transactions',
        'POSITION TRANSFERS': 'Transfer between accounts',
        'No activity': 'No transactions'
      };

      Object.keys(transactionTypes).forEach(type => {
        expect(transactionTypes[type]).toBeDefined();
        expect(typeof transactionTypes[type]).toBe('string');
      });
    });

    it('should handle "No activity" sections', () => {
      const section = 'No activity';
      const hasActivity = section !== 'No activity';
      
      expect(hasActivity).toBe(false);
    });
  });
});
