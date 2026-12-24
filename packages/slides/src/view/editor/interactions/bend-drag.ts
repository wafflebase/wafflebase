import type { ConnectorElement } from '../../../model/connector';
import type { SlidesStore } from '../../../store/store';

/**
 * Commit what `dragBend` returned through the store. Caller is responsible
 * for wrapping in `store.batch(...)` so undo treats the whole drag as one op.
 */
export function commitBend(
  store: SlidesStore,
  slideId: string,
  connectorId: string,
  patch: Pick<ConnectorElement, 'preset' | 'elbowBend' | 'curveBend'>,
): void {
  if (patch.preset) store.updateConnectorPreset(slideId, connectorId, patch.preset);
  else if (patch.elbowBend !== undefined) store.updateConnectorElbowBend(slideId, connectorId, patch.elbowBend);
  else if (patch.curveBend !== undefined) store.updateConnectorCurveBend(slideId, connectorId, patch.curveBend);
}
