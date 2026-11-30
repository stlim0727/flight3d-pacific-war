// The normalized Sketchfab export merges the spinner, blades and airframe
// into one material mesh. Recover whole components across UV/normal seams.
export function splitA6m2Propeller(doc, pivot) {
  const body = doc.getRoot().listNodes().find(node => node.getName() === 'Object_7');
  const primitives = body?.getMesh()?.listPrimitives();
  if (primitives?.length !== 1) throw new Error('Unexpected A6M2 airframe mesh');
  const [primitive] = primitives;
  const positions = primitive.getAttribute('POSITION');
  const indices = primitive.getIndices();
  const points = Array.from({ length: positions.getCount() }, (_, i) => positions.getElement(i, []));
  const keys = points.map(point => point.map(value => Math.round(value * 1e5)).join(','));
  const parents = new Map();
  function root(key) {
    while (parents.has(key)) key = parents.get(key);
    return key;
  }

  const triangles = [];
  for (let i = 0; i < indices.getCount(); i += 3) {
    const triangle = [indices.getScalar(i), indices.getScalar(i + 1), indices.getScalar(i + 2)];
    const first = root(keys[triangle[0]]);
    for (const vertex of triangle.slice(1)) {
      const other = root(keys[vertex]);
      if (other !== first) parents.set(other, first);
    }
    triangles.push(triangle);
  }

  const components = new Map();
  for (const triangle of triangles) {
    const key = root(keys[triangle[0]]);
    if (!components.has(key)) components.set(key, []);
    components.get(key).push(...triangle);
  }

  // In baked aircraft coordinates the nose points down -Z. Select only the
  // spinner and the three blades entirely ahead of the engine collar.
  const nose = [...components.values()].filter(vertices => vertices.every(i => points[i][2] < -1.85));
  const spinner = nose.find(vertices => vertices.length === 208 * 3);
  const blades = nose.filter(vertices => vertices.length === 130 * 3);
  if (nose.length !== 4 || !spinner || blades.length !== 3) {
    throw new Error('Expected the original A6M2 spinner and three blades at the nose');
  }
  const hub = [0, 1, 2].map(axis => {
    const coordinates = spinner.map(i => points[i][axis]);
    return (Math.min(...coordinates) + Math.max(...coordinates)) / 2;
  });

  function subset(vertices, offset) {
    const unique = [...new Set(vertices)];
    const remap = new Map(unique.map((vertex, index) => [vertex, index]));
    const result = doc.createPrimitive().setMaterial(primitive.getMaterial());
    result.setIndices(doc.createAccessor().setArray(new Uint16Array(vertices.map(i => remap.get(i)))));
    for (const semantic of primitive.listSemantics()) {
      const source = primitive.getAttribute(semantic);
      const data = new (source.getArray().constructor)(unique.length * source.getElementSize());
      const attribute = doc.createAccessor().setType(source.getType())
        .setNormalized(source.getNormalized()).setArray(data);
      unique.forEach((vertex, index) => {
        const value = source.getElement(vertex, []);
        if (semantic === 'POSITION') {
          for (let axis = 0; axis < 3; axis++) value[axis] -= offset[axis];
        }
        attribute.setElement(index, value);
      });
      result.setAttribute(semantic, attribute);
    }
    return result;
  }

  const moving = new Set(nose.flat());
  const fixed = triangles.filter(([vertex]) => !moving.has(vertex)).flat();
  body.getMesh().addPrimitive(subset(fixed, [0, 0, 0])).removePrimitive(primitive);
  const propeller = doc.createMesh().addPrimitive(subset(nose.flat(), hub));
  primitive.dispose();
  pivot.addChild(doc.createNode('A6M2_Propeller').setTranslation(hub).setMesh(propeller));
}
