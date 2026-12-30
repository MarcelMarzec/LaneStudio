import { dispatch as d3_dispatch } from 'd3-dispatch';

/** The Lanes mode's tool on the selected road: none, dragging its lane lines and kerbs, or placing the way line in it (studio/mode_lanes.ts) */
export type LaneTool = 'select' | 'width' | 'place';

/** What the Paint tool writes: a lane key and value, or a lane type */
export interface PaintValue {
    /** a `*:lanes` key id, `kind` for the lane type, or `line` for the line between two lanes (`LinePaint`) */
    key: string;
    value: string;
}

export interface LaneTools {
    tool(): LaneTool;
    setTool(tool: LaneTool): void;
    paint(): PaintValue;
    setPaint(paint: PaintValue): void;
    on(type: `change${string}`, listener: (() => void) | null): LaneTools;
}

const toolsByContext = new WeakMap<iD.Context, LaneTools>();

export function laneTools(context: iD.Context): LaneTools {
    const existing = toolsByContext.get(context);
    if (existing) return existing;

    const dispatch = d3_dispatch('change');
    let _tool: LaneTool = 'select';
    let _paint: PaintValue = { key: 'kind', value: 'bus' };

    const tools: LaneTools = {
        tool: () => _tool,
        setTool(tool) {
            _tool = tool;
            context.container().classed('lanes-tool-width', tool === 'width');
            dispatch.call('change', tools);
        },
        paint: () => _paint,
        setPaint(paint) {
            _paint = paint;
            dispatch.call('change', tools);
        },
        on(type, listener) {
            dispatch.on(type as 'change', listener as () => void);
            return tools;
        }
    };

    toolsByContext.set(context, tools);
    return tools;
}
