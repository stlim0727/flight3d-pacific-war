import { meshComponents, subsetPrimitive } from './aircraft-mesh-parts.mjs';

// The normalized Sketchfab export merges the spinner, blades and airframe
// into one material mesh. Recover whole components across UV/normal seams.
export function splitA6m2Propeller(doc, pivot) {
  const body = doc.getRoot().listNodes().find(node => node.getName() === 'Object_7');
  const primitives = body?.getMesh()?.listPrimitives();
  if (primitives?.length !== 1) throw new Error('Unexpected A6M2 airframe mesh');
  const [primitive] = primitives;
  const { points, components } = meshComponents(primitive);

  // In baked aircraft coordinates the nose points down -Z. Select only the
  // spinner and the three blades entirely ahead of the engine collar.
  const nose = components.filter(vertices => vertices.every(i => points[i][2] < -1.85));
  const spinner = nose.find(vertices => vertices.length === 208 * 3);
  const blades = nose.filter(vertices => vertices.length === 130 * 3);
  if (nose.length !== 4 || !spinner || blades.length !== 3) {
    throw new Error('Expected the original A6M2 spinner and three blades at the nose');
  }
  const hub = [0, 1, 2].map(axis => {
    const coordinates = spinner.map(i => points[i][axis]);
    return (Math.min(...coordinates) + Math.max(...coordinates)) / 2;
  });

  const fixed = components.filter(vertices => !nose.includes(vertices)).flat();
  body.getMesh().addPrimitive(subsetPrimitive(doc, primitive, fixed)).removePrimitive(primitive);
  const propeller = doc.createMesh().addPrimitive(subsetPrimitive(doc, primitive, nose.flat(), hub));
  primitive.dispose();
  pivot.addChild(doc.createNode('A6M2_Propeller').setTranslation(hub).setMesh(propeller));
}
