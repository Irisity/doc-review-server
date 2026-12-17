import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { DraftsContext, type Drafts } from '../lib/drafts';
import { CommentForm } from './CommentForm';

/** A reply form whose Send to agent box starts at `initialSendToAgent`. */
function replyForm(initialSendToAgent: boolean, draftKey?: string) {
  return (
    <CommentForm
      label="Reply"
      submitLabel="Reply"
      initialSendToAgent={initialSendToAgent}
      onSubmit={vi.fn(async () => {})}
      onCancel={vi.fn()}
      draftKey={draftKey}
    />
  );
}

const box = () => screen.getByLabelText('Send to agent') as HTMLInputElement;

describe('Send to agent while the reply form is open', () => {
  it("ticks when the agent's message arrives after the form opened", () => {
    const { rerender } = render(replyForm(false));
    fireEvent.change(screen.getByLabelText('Reply'), { target: { value: 'One more thing' } });
    expect(box().checked).toBe(false);

    rerender(replyForm(true));

    expect(box().checked).toBe(true);
  });

  it('stays unticked when the reader unticked it by hand', () => {
    const { rerender } = render(replyForm(false));
    fireEvent.click(box());
    fireEvent.click(box());

    rerender(replyForm(true));

    expect(box().checked).toBe(false);
  });

  it('stays ticked when a reply from a person follows the agent', () => {
    const { rerender } = render(replyForm(true));

    rerender(replyForm(false));

    expect(box().checked).toBe(true);
  });

  it("ticks a restored draft that the agent's message now directly precedes", () => {
    const drafts: Drafts = new Map([['reply:t1', { text: 'One more thing', sendToAgent: false }]]);

    render(
      <DraftsContext.Provider value={drafts}>{replyForm(true, 'reply:t1')}</DraftsContext.Provider>,
    );

    expect(box().checked).toBe(true);
  });

  it('keeps a restored draft unticked when the reader unticked it by hand', () => {
    const drafts: Drafts = new Map([
      ['reply:t1', { text: 'Between us', sendToAgent: false, chosen: true }],
    ]);

    render(
      <DraftsContext.Provider value={drafts}>{replyForm(true, 'reply:t1')}</DraftsContext.Provider>,
    );

    expect(box().checked).toBe(false);
  });
});
