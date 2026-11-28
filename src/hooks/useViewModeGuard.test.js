import { describe, it, expect, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { useViewModeGuard } from './useViewModeGuard';

describe('useViewModeGuard', () => {
  it('coerces a persisted admin viewMode to reader for a non-admin once auth resolves', () => {
    const setViewMode = vi.fn();
    renderHook(() => useViewModeGuard({
      viewMode: 'admin', setViewMode, authState: 'active', caps: ['reader', 'chat'],
    }));
    expect(setViewMode).toHaveBeenCalledWith('reader');
  });

  // Talk was a view while it was being built, and `talk` is a role: the role names no view.
  it('a view that is gone moves on, even for someone holding a role of the same name', () => {
    const setViewMode = vi.fn();
    renderHook(() => useViewModeGuard({ viewMode: 'talk', setViewMode, authState: 'active', caps: ['reader', 'chat', 'talk'] }));
    expect(setViewMode).toHaveBeenCalledWith('reader');
  });

  it('keeps the admin view for an actual admin', () => {
    const setViewMode = vi.fn();
    renderHook(() => useViewModeGuard({
      viewMode: 'admin', setViewMode, authState: 'active', caps: ['admin'],
    }));
    expect(setViewMode).not.toHaveBeenCalled();
  });

  it('waits for the auth probe before coercing (boot race guard)', () => {
    const setViewMode = vi.fn();
    renderHook(() => useViewModeGuard({
      viewMode: 'admin', setViewMode, authState: 'loading', caps: [],
    }));
    expect(setViewMode).not.toHaveBeenCalled();
  });

  it('leaves a permitted non-admin view mode alone', () => {
    const setViewMode = vi.fn();
    renderHook(() => useViewModeGuard({
      viewMode: 'chat', setViewMode, authState: 'active', caps: ['reader', 'chat'],
    }));
    expect(setViewMode).not.toHaveBeenCalled();
  });

  it('coerces chat to reader when the user lacks the chat capability', () => {
    const setViewMode = vi.fn();
    renderHook(() => useViewModeGuard({
      viewMode: 'chat', setViewMode, authState: 'active', caps: ['reader'],
    }));
    expect(setViewMode).toHaveBeenCalledWith('reader');
  });

  it('coerces reader to chat when the user lacks the reader capability but has chat', () => {
    const setViewMode = vi.fn();
    renderHook(() => useViewModeGuard({
      viewMode: 'reader', setViewMode, authState: 'active', caps: ['chat'],
    }));
    expect(setViewMode).toHaveBeenCalledWith('chat');
  });

  it('coerces reader to admin when the user only has the admin capability', () => {
    const setViewMode = vi.fn();
    renderHook(() => useViewModeGuard({
      viewMode: 'reader', setViewMode, authState: 'active', caps: ['admin'],
    }));
    expect(setViewMode).toHaveBeenCalledWith('admin');
  });

  it('does nothing when caps is empty — AuthGate NoAccessScreen covers that case', () => {
    const setViewMode = vi.fn();
    renderHook(() => useViewModeGuard({
      viewMode: 'reader', setViewMode, authState: 'active', caps: [],
    }));
    expect(setViewMode).not.toHaveBeenCalled();
  });

  it('leaves the ungated Library view alone (no matching capability needed)', () => {
    // Regression: Library is capability-free, so a reader-only user opening it
    // must not be bounced back to reader.
    const setViewMode = vi.fn();
    renderHook(() => useViewModeGuard({
      viewMode: 'library', setViewMode, authState: 'active', caps: ['reader'],
    }));
    expect(setViewMode).not.toHaveBeenCalled();
  });

  it('leaves Library alone for a chat-only user too', () => {
    const setViewMode = vi.fn();
    renderHook(() => useViewModeGuard({
      viewMode: 'library', setViewMode, authState: 'active', caps: ['chat'],
    }));
    expect(setViewMode).not.toHaveBeenCalled();
  });

  it('moves a browser still on the old Settings view (now a dialog) to the reader', () => {
    const setViewMode = vi.fn();
    renderHook(() => useViewModeGuard({
      viewMode: 'settings', setViewMode, authState: 'active', caps: ['reader'],
    }));
    expect(setViewMode).toHaveBeenCalledWith('reader');
  });

  it('keeps the phone view for an active user, whatever capabilities they hold', () => {
    const setViewMode = vi.fn();
    renderHook(() => useViewModeGuard({
      viewMode: 'phone', setViewMode, authState: 'active', caps: ['reader'],
    }));
    expect(setViewMode).not.toHaveBeenCalled();
  });
});
