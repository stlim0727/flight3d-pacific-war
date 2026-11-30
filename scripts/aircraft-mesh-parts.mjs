// Recover whole components across UV and normal seams.
export function meshComponents(primitive) {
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
  return { points, components: [...components.values()] };
}

export function subsetPrimitive(doc, primitive, vertices, offset = [0, 0, 0]) {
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
