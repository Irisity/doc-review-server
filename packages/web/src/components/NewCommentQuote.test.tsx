import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NewCommentQuote } from './NewCommentQuote';

/** Give the page a clipboard whose `writeText` is `writeText`. */
function stubClipboard(writeText: (text: string) => Promise<void>) {
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
}

afterEach(() => {
  Reflect.deleteProperty(navigator, 'clipboard');
  vi.useRealTimers();
});

describe('the copy button on the new comment quote', () => {
  it('copies the quote and says so', async () => {
    const writeText = vi.fn(async () => {});
    stubClipboard(writeText);
    render(<NewCommentQuote quote="run the tests" />);

    fireEvent.click(screen.getByRole('button', { name: 'Copy quote' }));

    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith('run the tests');
  });

  it('offers to copy again once the confirmation has shown', async () => {
    vi.useFakeTimers();
    stubClipboard(async () => {});
    render(<NewCommentQuote quote="run the tests" />);

    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Copy quote' }));
    });
    expect(screen.getByRole('button', { name: 'Copied' })).toBeTruthy();
    act(() => vi.advanceTimersByTime(1500));

    expect(screen.getByRole('button', { name: 'Copy quote' })).toBeTruthy();
  });

  it('tells the reviewer how to copy by hand when the browser refuses', async () => {
    stubClipboard(async () => {
      throw new DOMException('Write permission denied.', 'NotAllowedError');
    });
    render(<NewCommentQuote quote="run the tests" />);

    fireEvent.click(screen.getByRole('button', { name: 'Copy quote' }));

    expect((await screen.findByRole('alert')).textContent).toBe(
      'The browser did not let the page copy the quote. Select the quote and press Ctrl+C.',
    );
  });
});
