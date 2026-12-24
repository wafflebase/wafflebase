/** SmartArt parts: content as an outline, and layouts in the manner of Office's own. */

const D = 'http://schemas.openxmlformats.org/drawingml/2006/diagram';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const wrap = (tag: string, body: string): string => `<dgm:${tag} xmlns:dgm="${D}" xmlns:a="${A}">${body}</dgm:${tag}>`;

export interface Item {
  text: string;
  asst?: boolean;
  items?: Item[];
}

/** `pres` are points of type `pres`, as XML. */
export function buildDataModel(items: Item[], pres = ''): string {
  const points = ['<dgm:pt modelId="0" type="doc"/>'];
  const links: string[] = [];
  let id = 0;
  const add = (parent: string, list: Item[]): void =>
    list.forEach(({ text, asst, items: inner = [] }, i) => {
      const own = `n${++id}`;
      points.push(
        `<dgm:pt modelId="${own}"${asst ? ' type="asst"' : ''}><dgm:prSet/><dgm:spPr/><dgm:t><a:bodyPr/><a:lstStyle/>` +
          `<a:p><a:r><a:rPr lang="en-US"/><a:t>${text}</a:t></a:r></a:p></dgm:t></dgm:pt>`,
        `<dgm:pt modelId="p${own}" type="parTrans" cxnId="c${own}"/><dgm:pt modelId="s${own}" type="sibTrans" cxnId="c${own}"/>`,
      );
      links.push(
        `<dgm:cxn modelId="c${own}" srcId="${parent}" destId="${own}" srcOrd="${i}" destOrd="0" parTransId="p${own}" sibTransId="s${own}"/>`,
      );
      add(own, inner);
    });
  add('0', items);
  return wrap('dataModel', `<dgm:ptLst>${points.join('')}${pres}</dgm:ptLst><dgm:cxnLst>${links.join('')}</dgm:cxnLst><dgm:bg/><dgm:whole/>`);
}

const constr = (attributes: string): string => `<dgm:constr ${attributes}/>`;
const constrs = (...list: string[]): string => `<dgm:constrLst>${list.map(constr).join('')}</dgm:constrLst>`;
const rules = (...list: string[]): string => `<dgm:ruleLst>${list.map((a) => `<dgm:rule ${a}/>`).join('')}</dgm:ruleLst>`;
/** How nearly every text ends: smaller, down to 5 points. */
const SHRINK = rules('type="primFontSz" val="5" fact="NaN" max="NaN"');
const alg = (type: string, params: Record<string, string> = {}): string =>
  `<dgm:alg type="${type}">${Object.entries(params).map(([k, v]) => `<dgm:param type="${k}" val="${v}"/>`).join('')}</dgm:alg>`;
const node = (name: string, body: string, style = ''): string =>
  `<dgm:layoutNode name="${name}"${style && ` styleLbl="${style}"`}>${body}</dgm:layoutNode>`;
const shape = (type: string, adj = ''): string => `<dgm:shape type="${type}">${adj}</dgm:shape>`;
const NO_SHAPE = '<dgm:shape/>';
const each = (axis: string, ptType: string, body: string, more = ''): string =>
  `<dgm:forEach axis="${axis}" ptType="${ptType}"${more}>${body}</dgm:forEach>`;
const SELF = '<dgm:presOf axis="desOrSelf" ptType="node"/>';
const MARGINS = ['tMarg', 'bMarg', 'lMarg', 'rMarg'].map((m) => `type="${m}" refType="primFontSz" fact="0.3"`);
const layout = (body: string): string =>
  wrap('layoutDef', `<dgm:title val=""/><dgm:sampData><dgm:dataModel><dgm:ptLst/></dgm:dataModel></dgm:sampData>${body}`);

export const LAYOUTS = {
  /** Rows of blocks. */
  blocks: layout(
    node('diagram',
      '<dgm:varLst><dgm:dir/></dgm:varLst>' +
      `<dgm:choose name="a"><dgm:if name="b" func="var" arg="dir" op="equ" val="norm">${alg('snake', { grDir: 'tL', flowDir: 'row', contDir: 'sameDir', off: 'ctr' })}</dgm:if>` +
      `<dgm:else name="c">${alg('snake', { grDir: 'tR', flowDir: 'row', contDir: 'sameDir', off: 'ctr' })}</dgm:else></dgm:choose>${NO_SHAPE}` +
      constrs(
        'type="w" for="ch" forName="node" refType="w"',
        'type="h" for="ch" forName="node" refType="w" refFor="ch" refForName="node" fact="0.6"',
        'type="w" for="ch" forName="sibTrans" refType="w" refFor="ch" refForName="node" fact="0.1"',
        'type="sp" refType="w" refFor="ch" refForName="sibTrans"',
        'type="primFontSz" for="ch" forName="node" op="equ" val="65"',
      ) +
      each('ch', 'node',
        node('node', alg('tx') + shape('rect') + SELF + constrs(...MARGINS) + SHRINK, 'node1') +
        each('followSib', 'sibTrans', node('sibTrans', alg('sp') + NO_SHAPE), ' cnt="1"')),
    ),
  ),
  /** Boxes with arrows from one to the next. */
  process: layout(
    node('Name0',
      alg('lin', { linDir: 'fromL' }) + NO_SHAPE +
      constrs(
        'type="w" for="ch" ptType="node" refType="w"', 'type="h" for="ch" ptType="node" op="equ"',
        'type="primFontSz" for="ch" ptType="node" op="equ" val="65"',
        'type="w" for="ch" ptType="sibTrans" refType="w" refFor="ch" refPtType="node" fact="0.4"',
      ) +
      each('ch', 'node',
        node('node', alg('tx') + shape('roundRect', '<dgm:adjLst><dgm:adj idx="1" val="0.1"/></dgm:adjLst>') + SELF +
          constrs('type="h" refType="w" fact="0.6"', ...MARGINS) +
          rules('type="primFontSz" val="18"', 'type="h" fact="1.5"', 'type="primFontSz" val="5"', 'type="h" val="INF"'), 'node1') +
        each('followSib', 'sibTrans',
          node('sibTrans',
            alg('conn', { begPts: 'auto', endPts: 'auto' }) + shape('conn') + '<dgm:presOf axis="self"/>' +
            constrs('type="h" refType="w" fact="0.62"', 'type="connDist"', 'type="begPad" refType="connDist" fact="0.25"', 'type="endPad" refType="connDist" fact="0.22"'),
            'sibTrans2D1'),
          ' cnt="1"')),
    ),
  ),
  /** Circles in a ring, arrows between them. */
  cycle: layout(
    node('cycle',
      alg('cycle', { stAng: '0', spanAng: '360' }) + NO_SHAPE +
      constrs('type="w" for="ch" ptType="node" refType="w"', 'type="sibSp" refType="w" refFor="ch" refPtType="node" fact="0.5"',
        'type="w" for="ch" ptType="sibTrans" refType="w" refFor="ch" refPtType="node" fact="0.25"',
        'type="primFontSz" for="ch" ptType="node" op="equ" val="65"') +
      each('ch', 'node',
        node('node', alg('tx') + shape('ellipse') + SELF + constrs('type="h" refType="w"', ...MARGINS) + SHRINK, 'node1') +
        each('followSib', 'sibTrans',
          node('sibTrans', alg('conn') + shape('conn') + constrs('type="h" refType="w" fact="1.35"', 'type="connDist"', 'type="begPad" refType="connDist" fact="0.15"', 'type="endPad" refType="connDist" fact="0.15"'), 'sibTrans2D1'),
          ' cnt="1" hideLastTrans="0"')),
    ),
  ),
  /** A tree, parents over their children. */
  tree: layout(
    node('hierChild1',
      alg('hierChild', { linDir: 'fromL' }) + NO_SHAPE +
      constrs(
        'type="w" for="des" forName="composite" refType="w"',
        'type="h" for="des" forName="composite" refType="w" refFor="des" refForName="composite" fact="0.5"',
        'type="sibSp" refType="w" refFor="des" refForName="composite" fact="0.1"',
        'type="sibSp" for="des" forName="hierChild2" refType="sibSp"',
        'type="sp" for="des" forName="hierRoot" refType="h" refFor="des" refForName="composite" fact="0.4"',
        'type="primFontSz" for="des" ptType="node" op="equ" val="65"',
      ) +
      `<dgm:forEach name="tree" axis="ch" ptType="node">` +
      each('self', 'node',
        node('hierRoot',
          alg('hierRoot') + NO_SHAPE +
          node('composite', alg('tx') + shape('roundRect') + '<dgm:presOf axis="self"/>' + constrs(...MARGINS) + SHRINK, 'node0') +
          node('hierChild2',
            alg('hierChild', { linDir: 'fromL' }) + NO_SHAPE +
            each('ch', 'node',
              `<dgm:forEach axis="precedSib" ptType="parTrans" st="-1" cnt="1">` +
              node('line', alg('conn', { dim: '1D', endSty: 'noArr', connRout: 'bend', bendPt: 'end', begPts: 'bCtr', endPts: 'tCtr', srcNode: 'composite', dstNode: 'composite' }) + shape('conn') + constrs('type="begPad"', 'type="endPad"'), 'parChTrans1D2') +
              '</dgm:forEach>' + '<dgm:forEach axis="self"><dgm:forEach ref="one"/></dgm:forEach>'))),
      ).replace('<dgm:forEach axis="self"', '<dgm:forEach name="one" axis="self"') +
      '</dgm:forEach>',
    ),
  ),
  /** Slices of a triangle. */
  pyramid: layout(
    node('Name0',
      alg('pyra', { linDir: 'fromB' }) + NO_SHAPE + constrs('type="primFontSz" for="des" ptType="node" op="equ" val="65"') +
      each('ch', 'node', node('level', alg('tx') + shape('trapezoid') + SELF + SHRINK, 'node1')),
    ),
  ),
  /** Bars as high as their text, which shrinks when they do not fit below each other. */
  bars: layout(
    node('linear',
      alg('lin', { linDir: 'fromT', vertAlign: 'mid' }) + NO_SHAPE +
      constrs('type="w" for="ch" forName="bar" refType="w"', 'type="h" for="ch" forName="bar" refType="primFontSz" refFor="ch" refForName="bar" fact="0.52"',
        'type="primFontSz" for="ch" forName="bar" op="equ" val="65"', 'type="h" for="ch" forName="gap" refType="primFontSz" refFor="ch" refForName="bar" fact="0.08"') +
      rules('type="primFontSz" for="ch" forName="bar" val="5"') +
      each('ch', 'node',
        node('bar', alg('tx', { parTxLTRAlign: 'l' }) + shape('roundRect') + SELF + constrs(...MARGINS) + rules('type="h" val="INF"'), 'node1') +
        each('followSib', 'sibTrans', node('gap', alg('sp') + NO_SHAPE), ' cnt="1"')),
    ),
  ),
  /** Columns that get narrower before anything else gives way. */
  columns: layout(
    node('Name0',
      alg('lin', { linDir: 'fromL' }) + NO_SHAPE +
      constrs('type="w" for="ch" forName="column" refType="w"', 'type="h" for="ch" forName="column" refType="h"', 'type="primFontSz" for="ch" forName="column" op="equ" val="65"') +
      rules('type="w" for="ch" forName="column" val="0"', 'type="primFontSz" for="ch" forName="column" val="5"') +
      each('ch', 'node', node('column', alg('tx') + shape('rect') + SELF, 'node1')),
    ),
  ),
  /** A heading over its list, side by side. */
  lists: layout(
    node('Name0',
      alg('lin', { linDir: 'fromL', nodeVertAlign: 't' }) + NO_SHAPE +
      constrs('type="h" for="ch" forName="composite" refType="h"', 'type="w" for="ch" forName="composite" refType="w"',
        'type="w" for="ch" forName="space" refType="w" refFor="ch" refForName="composite" fact="0.14"',
        'type="primFontSz" for="des" forName="head" op="equ" val="40"', 'type="primFontSz" for="des" forName="list" op="equ" val="30"') +
      each('ch', 'node',
        node('composite',
          alg('composite') + NO_SHAPE +
          constrs('type="h" for="ch" forName="head" refType="h" fact="0.2"', 'type="l" for="ch" forName="head"', 'type="t" for="ch" forName="head" val="0"',
            'type="t" for="ch" forName="list" refType="b" refFor="ch" refForName="head"', 'type="b" for="ch" forName="list" refType="h"',
            'type="h" for="ch" forName="list" refType="h" fact="0.8"') +
          node('head', alg('tx') + shape('rect') + '<dgm:presOf axis="self" ptType="node"/>' + SHRINK, 'alignNode1') +
          node('list', alg('tx', { stBulletLvl: '1' }) + shape('rect') + '<dgm:presOf axis="des" ptType="node"/>' + constrs('type="secFontSz" refType="primFontSz"', 'type="lMarg" refType="primFontSz" fact="0.42"') + SHRINK, 'alignAccFollowNode1')) +
        each('followSib', 'sibTrans', node('space', alg('sp') + NO_SHAPE), ' cnt="1"')),
    ),
  ),
};

/** The cycle, with other connectors. */
export const cycleWith = (params: Record<string, string>): string =>
  LAYOUTS.cycle.replace('styleLbl="sibTrans2D1"', params.dim === '1D' ? 'styleLbl="parChTrans1D2"' : 'styleLbl="sibTrans2D1"')
    .replace('<dgm:alg type="conn">', `<dgm:alg type="conn">${Object.entries(params).map(([k, v]) => `<dgm:param type="${k}" val="${v}"/>`).join('')}`);

const list = (name: string, colors: string[], meth = 'repeat'): string =>
  `<dgm:${name} meth="${meth}">${colors.map((c) => `<a:schemeClr val="${c}"/>`).join('')}</dgm:${name}>`;
export const COLORS = wrap(
  'colorsDef',
  ['node0', 'node1', 'alignNode1'].map((name) =>
    `<dgm:styleLbl name="${name}">${list('fillClrLst', ['accent1', 'accent2'])}${list('linClrLst', ['lt1'])}${list('txFillClrLst', ['lt1'])}</dgm:styleLbl>`).join('') +
  `<dgm:styleLbl name="sibTrans2D1"><dgm:fillClrLst><a:schemeClr val="accent1"><a:tint val="60000"/></a:schemeClr></dgm:fillClrLst><dgm:linClrLst><a:schemeClr val="accent1"><a:tint val="60000"/></a:schemeClr></dgm:linClrLst></dgm:styleLbl>` +
  `<dgm:styleLbl name="parChTrans1D2">${list('linClrLst', ['accent1'])}${list('txFillClrLst', ['tx1'])}</dgm:styleLbl>` +
  `<dgm:styleLbl name="alignAccFollowNode1"><dgm:fillClrLst><a:schemeClr val="accent1"><a:tint val="40000"/></a:schemeClr></dgm:fillClrLst>${list('linClrLst', ['accent1'])}${list('txFillClrLst', ['dk1'])}</dgm:styleLbl>`,
);
const ref = (name: string, idx: string): string => `<a:${name} idx="${idx}"><a:scrgbClr r="0" g="0" b="0"/></a:${name}>`;
export const STYLE = wrap(
  'styleDef',
  [['node0', '2', '1'], ['node1', '2', '1'], ['alignNode1', '2', '1'], ['alignAccFollowNode1', '2', '1'], ['sibTrans2D1', '0', '1'], ['parChTrans1D2', '2', '0']]
    .map(([name, line, fill]) =>
      `<dgm:styleLbl name="${name}"><dgm:scene3d><a:camera prst="orthographicFront"/><a:lightRig rig="threePt" dir="t"/></dgm:scene3d><dgm:sp3d/>` +
      `<dgm:style>${ref('lnRef', line)}${ref('fillRef', fill)}${ref('effectRef', '0')}${ref('fontRef', 'minor')}</dgm:style></dgm:styleLbl>`)
    .join(''),
);
