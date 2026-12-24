import { pieceStore } from '../../../../modules/lanes/engine/pieces';
import type { WayPiece } from '../../../../modules/lanes/engine/protocol';

describe('the ways\' pieces, asked of the engine', () => {
    const piece = (from: number) => ({ from, to: from + 1, refs: [], edges: [], left: [], right: [] }) as WayPiece;
    type Ask = Parameters<typeof pieceStore>[0];
    type Answer = [string, WayPiece[]][];
    const settle = () => new Promise(resolve => { setTimeout(resolve); });

    it('are asked for once, together, and kept until the engine takes a change in, then given until the new ones come', async () => {
        const told = vi.fn();
        const ask = vi.fn<Ask>().mockResolvedValueOnce([['w1', [piece(0)]]]);
        let applied = () => {};
        const store = pieceStore(ask, listener => { applied = listener; });
        store.listen('spec', told);
        expect(store.get('w1')).toEqual([]);
        store.get('w1');
        store.get('w2');
        await settle();
        expect(ask.mock.calls).toEqual([[['w1', 'w2']]]);
        expect(told).toHaveBeenCalledTimes(1);
        expect(store.get('w1')).toEqual([piece(0)]);
        expect(store.get('w2')).toEqual([]);
        await settle();
        expect(ask).toHaveBeenCalledTimes(1);

        applied();
        ask.mockResolvedValueOnce([['w1', [piece(5)]]]);
        expect(store.get('w1')).toEqual([piece(0)]);
        await settle();
        expect(store.get('w1')).toEqual([piece(5)]);
    });

    it('forget none asked for while another answer is on its way', async () => {
        let answer: Parameters<ConstructorParameters<typeof Promise<Answer>>[0]>[0] = () => {};
        const ask = vi.fn<Ask>()
            .mockReturnValueOnce(new Promise(resolve => { answer = resolve; }))
            .mockResolvedValueOnce([['w4', [piece(4)]]]);
        const store = pieceStore(ask, () => {});
        store.get('w3');
        await settle();
        store.get('w4');
        await settle();
        answer([['w3', [piece(3)]]]);
        await settle();
        expect(store.get('w3')).toEqual([piece(3)]);
        expect(store.get('w4')).toEqual([piece(4)]);
    });
});
