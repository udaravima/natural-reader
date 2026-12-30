import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import ThinkingSwitch from './ThinkingSwitch';

const theme = { bg: '', bgSecondary: '', bgTertiary: '', border: '', text: '', textSecondary: '', textMuted: '', hover: '' };
const LEVELS = ['off', 'low', 'medium'];
const mount = (over = {}) => {
    const onChange = vi.fn();
    const view = render(<ThinkingSwitch theme={theme} levels={LEVELS} fallback="low" onChange={onChange} {...over} />);
    return { onChange, ...view };
};
const pick = (name) => {
    fireEvent.click(screen.getByRole('button', { name: /^Thinking/ }));
    fireEvent.click(screen.getByRole('menuitemradio', { name }));
};

describe('ThinkingSwitch', () => {
    it('shows the default until the person picks, and offers only what the admin allows', () => {
        const { onChange } = mount();
        const chip = screen.getByRole('button', { name: 'Thinking: Low' });
        fireEvent.click(chip);
        expect(screen.getAllByRole('menuitemradio').map((o) => o.querySelector('span').textContent)).toEqual(['Off', 'Low (default)', 'Medium']);
        expect(screen.getByRole('menuitemradio', { name: /^Low/ })).toHaveAttribute('aria-checked', 'true');
        fireEvent.click(chip);
        pick(/^Medium/);
        expect(onChange).toHaveBeenCalledWith('medium');
    });

    it('picking the default goes back to following the admin', () => {
        const { onChange } = mount({ choice: 'medium' });
        expect(screen.getByRole('button', { name: 'Thinking: Medium' })).toBeInTheDocument();
        pick(/^Low/);
        expect(onChange).toHaveBeenCalledWith(null);
    });

    it('shows a pick the admin no longer allows as the highest allowed level', () => {
        mount({ choice: 'high' });
        expect(screen.getByRole('button', { name: 'Thinking: Medium' })).toBeInTheDocument();
    });

    it('is hidden with one level, and for a model that says it cannot think', () => {
        const { container, rerender } = mount({ levels: ['off'] });
        expect(container).toBeEmptyDOMElement();
        rerender(<ThinkingSwitch theme={theme} levels={LEVELS} fallback="low" modelThinks={false} />);
        expect(container).toBeEmptyDOMElement();
        rerender(<ThinkingSwitch theme={theme} levels={LEVELS} fallback="low" modelThinks={null} />);   // it didn't say
        expect(container).not.toBeEmptyDOMElement();
    });
});
