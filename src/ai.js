
const actions = [
  'create',
  'move',
  'rotate',
  'scale',
  'delete',
  'skew',
  'taper',
  'bend'
];

const shapes = ['cube', 'sphere', 'cylinder'];

const own = (object, key) => Object.hasOwn(object, key);

// Validate that the value is a JSON object
function record(value) {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value)
  ) {
    throw new Error('Expected one JSON object.');
  }
}

// Validate required and allowed fields
function keys(value, required, optional = []) {
  record(value);

  const allowed = [...required, ...optional];

  if (
    required.some(key => !own(value, key)) ||
    Object.keys(value).some(key => !allowed.includes(key))
  ) {
    throw new Error(
      'Missing or unexpected command fields.'
    );
  }
}

// Validate 3D vectors
function vector(value, positive = false) {
  keys(value, ['x', 'y', 'z']);

  if (
    Object.values(value).some(
      n =>
        typeof n !== 'number' ||
        !Number.isFinite(n) ||
        Math.abs(n) > 10000 ||
        (positive && n < 0.001)
    )
  ) {
    throw new Error(
      'Invalid coordinates: use finite numbers within ±10000; sizes/scales must be at least 0.001.'
    );
  }
}

// Validate structured editor commands
export function validateCommand(command) {
  record(command);

  if (!actions.includes(command.action)) {
    throw new Error('Unsupported action.');
  }

  // CREATE
  if (command.action === 'create') {
    keys(
      command,
      ['action', 'shape'],
      ['dimensions', 'position']
    );

    if (!shapes.includes(command.shape)) {
      throw new Error('Unsupported shape.');
    }

    if (own(command, 'position')) {
      vector(command.position);
    }

    if (own(command, 'dimensions')) {
      const fields =
        command.shape === 'cube'
          ? ['width', 'height', 'depth']
          : command.shape === 'sphere'
            ? ['radius']
            : ['radius', 'height'];

      keys(command.dimensions, fields);

      for (const n of Object.values(command.dimensions)) {
        if (
          typeof n !== 'number' ||
          !Number.isFinite(n) ||
          n < 0.001 ||
          n > 10000
        ) {
          throw new Error('Invalid dimensions.');
        }
      }
    }

    return command;
  }

  // BEND / TAPER / SKEW
  if (command.action === 'bend') {
    keys(command, ['action', 'target', 'axis', 'direction', 'angle']);
    if (
      !['x', 'y', 'z'].includes(command.axis) ||
      !['x', 'y', 'z'].includes(command.direction) ||
      command.axis === command.direction ||
      typeof command.angle !== 'number' ||
      !Number.isFinite(command.angle) ||
      Math.abs(command.angle) > 180
    ) {
      throw new Error('Invalid bend options');
    }
  } else if (command.action === 'taper') {
    keys(command, ['action', 'target', 'axis', 'end', 'amount']);
    if (
      !['x', 'y', 'z'].includes(command.axis) ||
      !['positive', 'negative'].includes(command.end) ||
      typeof command.amount !== 'number' ||
      !Number.isFinite(command.amount) ||
      command.amount < -0.95 ||
      command.amount > 3
    ) {
      throw new Error('Invalid taper: choose axis x/y/z, end positive/negative, amount -0.95..3.');
    }
  } else if (command.action === 'skew') {
    keys(command, [
      'action',
      'target',
      'axis',
      'relativeTo',
      'amount'
    ]);

    const validAxes = ['x', 'y', 'z'];

    if (
      !validAxes.includes(command.axis) ||
      !validAxes.includes(command.relativeTo) ||
      command.axis === command.relativeTo
    ) {
      throw new Error('Invalid skew axes.');
    }

    if (
      typeof command.amount !== 'number' ||
      !Number.isFinite(command.amount) ||
      Math.abs(command.amount) > 10
    ) {
      throw new Error(
        'Skew amount must be between -10 and 10.'
      );
    }
  } else {
    // MOVE / ROTATE / SCALE / DELETE
    const field = {
      move: 'position',
      rotate: 'rotation',
      scale: 'scale'
    }[command.action];

    keys(
      command,
      [
        'action',
        'target',
        ...(field ? [field] : [])
      ]
    );

    if (field) {
      vector(
        command[field],
        field === 'scale'
      );
    }
  }

  // Validate target object
  if (
    command.target !== 'selected' &&
    !(
      Number.isSafeInteger(command.target) &&
      command.target > 0
    )
  ) {
    throw new Error(
      'Target must be selected or an object ID.'
    );
  }

  return command;
}
