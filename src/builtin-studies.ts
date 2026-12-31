// Use the same portable source and input keys in both locales and on every client.
export const builtinStudies = [
  {id:'MACD', name:'MACD', label:'Moving Average Convergence Divergence', ru:'Схождение и расхождение скользящих средних', source:`//@version=6
indicator("MACD", overlay=false)
src = input.source(close, "Source")
fast = input.int(12, "Fast length", minval=1)
slow = input.int(26, "Slow length", minval=1)
signal = input.int(9, "Signal length", minval=1)
[m,s,h] = ta.macd(src, fast, slow, signal)
plot(h, "Histogram", color=h >= 0 ? color.teal : color.red, style=plot.style_histogram)
plot(m, "MACD", color=color.blue)
plot(s, "Signal", color=color.orange)`},
  {id:'VWAP', name:'VWAP', label:'Volume Weighted Average Price · UTC day', ru:'Средневзвешенная по объёму цена · сутки UTC', source:`//@version=6
indicator("VWAP", overlay=true)
src = input.source(hlc3, "Source")
plot(ta.vwap(src), "VWAP", color=color.blue, linewidth=2)`},
  {id:'BB', name:'Bollinger Bands', label:'BB', ru:'Полосы Боллинджера · BB', source:`//@version=6
indicator("Bollinger Bands", overlay=true)
src = input.source(close, "Source")
period = input.int(20, "Length", minval=1)
mult = input.float(2.0, "Multiplier", minval=0.01)
[basis,upper,lower] = ta.bb(src, period, mult)
plot(basis, "Basis", color=color.blue)
plot(upper, "Upper", color=color.red)
plot(lower, "Lower", color=color.teal)`}
];
