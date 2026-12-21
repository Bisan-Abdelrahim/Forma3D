import * as T from 'three';

const tau = 2 * Math.PI;
export const ease = x => T.MathUtils.smoothstep(x, 0, 1);
export const orbit = (angle, radius) => [Math.cos(angle)*radius, Math.sin(angle)*radius];
export const floating = time => Math.sin(time * 1.2) * .045;

// Sample each surface on the same UV lattice so particles keep their identity.
export function vessel(u, v, point) {
  const angle = tau*u;
  const radius = .67 + .22*Math.cos(tau*(v-.24)) + .07*Math.sin(16*angle-7*v);
  return point.set(radius*Math.cos(angle), 2.2*v-1.1, radius*Math.sin(angle));
}

export function targets(columns, rows, surface) {
  const data = new Float32Array(columns*rows*3);
  const point = new T.Vector3();
  for (let i=0; i<columns*rows; i++) {
    surface((i%columns)/columns, Math.floor(i/columns)/(rows-1), point);
    point.toArray(data, i*3);
  }
  return data;
}

export function sculptureShapes(columns, rows) {
  const knot = new T.TorusKnotGeometry(.78, .265, columns, rows-1);
  const positions = knot.getAttribute('position');
  const shapes = {
    knot: targets(columns, rows, (u,v,p) =>
      p.fromBufferAttribute(positions, Math.round(u*columns)*rows + Math.round(v*(rows-1)))),
    sphere: targets(columns, rows, (u,v,p) => p.setFromSphericalCoords(1.12, Math.acos(1-2*v), tau*u)),
    ring: targets(columns, rows, (u,v,p) => {
      const [x,y] = orbit(tau*u, .89 + .36*Math.cos(tau*v));
      return p.set(x, y, .36*Math.sin(tau*v));
    }),
    vessel: targets(columns, rows, vessel),
    cloud: targets(columns, rows, (u,v,p) => p.setFromSphericalCoords(
      1.6 + .8*Math.sin(347*u+155*v), Math.acos(1-2*v), tau*u+v*12))
  };
  knot.dispose();
  return shapes;
}

export class ParticleMorph {
  constructor({columns=192, rows=36, size=.023, color=0x246479, speed=9, shape='knot'}={}) {
    this.shapes = sculptureShapes(columns, rows);
    this.speed = speed;
    this.attribute = new T.BufferAttribute(this.shapes[shape].slice(), 3).setUsage(T.DynamicDrawUsage);
    const geometry = new T.BufferGeometry().setAttribute('position', this.attribute);
    geometry.boundingSphere = new T.Sphere(new T.Vector3(), 2.5);
    this.points = new T.Points(geometry, new T.PointsMaterial({size, color, transparent:true}));
  }
  morph(from, to, fraction, dt) {
    const a=this.shapes[from], b=this.shapes[to], out=this.attribute.array;
    const weight=ease(fraction), blend=1-Math.exp(-this.speed*dt);
    if (blend===1 && (weight===0 || weight===1)) out.set(weight ? b : a);
    else for (let i=0; i<out.length; i++) out[i] += (a[i]+(b[i]-a[i])*weight-out[i])*blend;
    this.attribute.needsUpdate=true;
  }
  assemble(shape, progress, dt) { this.morph('cloud', shape, progress, dt); }
  disperse(shape, progress, dt) { this.morph(shape, 'cloud', progress, dt); }
  dispose() {
    this.points.geometry.dispose();
    this.points.material.dispose();
  }
}

export function scanReveal(geometry) {
  const group = new T.Group();
  const plane = new T.Plane(new T.Vector3(0,-1,0));
  const solid = new T.Mesh(geometry, new T.MeshStandardMaterial({
    color:0x5997a6, metalness:.32, roughness:.34, side:T.DoubleSide, clippingPlanes:[plane]
  }));
  const wire = new T.Mesh(geometry, new T.MeshBasicMaterial({
    wireframe:true, color:0x255a71, transparent:true, depthWrite:false
  }));
  const laser = new T.Mesh(new T.CircleGeometry(1.14,96), new T.MeshBasicMaterial({
    color:0x61ffff, transparent:true, side:T.DoubleSide, depthWrite:false
  }));
  laser.rotation.x = -Math.PI/2;
  const rim = new T.Mesh(new T.RingGeometry(1.126,1.14,96), new T.MeshBasicMaterial({
    color:0x008f98, side:T.DoubleSide
  }));
  laser.add(rim);
  group.add(solid,wire,laser);
  return {
    group,
    recolor(ink, clay, beam=0x61ffff) {
      wire.material.color.set(ink);
      solid.material.color.set(clay);
      rim.material.color.set(ink);
      laser.material.color.set(beam);
    },
    update(progress, opacity) {
      group.visible = opacity>0;
      laser.position.y = plane.constant = 2.24*(progress-.5);
      laser.visible = progress>0 && progress<1;
      laser.material.opacity = .35*opacity;
      wire.material.opacity = .26*opacity*(1-progress);
      solid.visible = progress>0;
    },
    dispose() {
      geometry.dispose();
      laser.geometry.dispose();
      rim.geometry.dispose();
      for (const mesh of [laser,rim,solid,wire]) mesh.material.dispose();
    }
  };
}
