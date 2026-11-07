// The literals of the package get their FQNs here (the literal files hold only their
// lists): their texts are under these FQNs, and they are `literal` stereotypes.
import { defineLiteral } from '@leyyo/core';
import { VectorFieldTypeItems } from './vector-field-type.ts';
import { VectorFilterOpItems } from './vector-filter-op.ts';
import { VectorMetricItems } from './vector-metric.ts';

defineLiteral(VectorFieldTypeItems, 'leyyo.vector.VectorFieldType');
defineLiteral(VectorFilterOpItems, 'leyyo.vector.VectorFilterOp');
defineLiteral(VectorMetricItems, 'leyyo.vector.VectorMetric');
