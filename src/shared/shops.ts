export type Ing = [id: string, label: string, color: string, text: string, width: number, texture?: string, bits?: string[]];
export type Drink = [name: string, recipe: string, price: number, tier: number];
export type Shop = {
  name: string; wall: string; tile: string; accent: string; glass: string; snack: string; machine: string;
  fruit?: string[]; ing: Ing[]; drinks: Drink[];
};

/** Can these layers still become this recipe, ignoring the order they went in? */
export const canMake = (recipe: string, layers: string) => {
  let left = recipe;
  return [...layers].every((k) => left.includes(k) && ((left = left.replace(k, '')), true));
};

// One shop per weekday, indexed by Date.getDay() (0 = Sunday).
// ing:    [id, label, color, label color, stream width, texture]. Order matters: it is the
//         sequence in which ingredients arrive over the glass.
// texture: ice, pearls, fizz and foam decorate a liquid; scoop, whip, sauce and bits are solids.
// drinks: [name, recipe from bottom to top, price, tier]. Tier 1 and 2 drinks join later in the run.
export const SHOPS: Shop[] = [
  {name:'Iced Tea Stand', wall:'#2b567c', tile:'#4379a3', accent:'#e8934a', glass:'tumbler', snack:'fruit', fruit:['#ffe066', '#ffa867', '#ffd23f'], machine:'taps',
   ing:[['I', 'Ice', '#cfeefa', '#1b4356', 13, 'ice'], ['T', 'Black tea', '#9a4a1c', '#fff', 8], ['H', 'Hibiscus', '#c2265a', '#fff', 8],
        ['P', 'Peach', '#ffa867', '#4d2408', 9], ['L', 'Lemonade', '#ffe66b', '#4b3d05', 9], ['M', 'Mint', '#62c48d', '#0e3a22', 8]],
   drinks:[['Arnold Palmer', 'TTLL', 4, 0], ['Iced Tea', 'ITTT', 4, 0], ['Pink Lemon', 'HLLL', 4, 0], ['Peach Ade', 'PPLL', 4, 0],
           ['Peach Tea', 'ITTP', 5, 1], ['Mint Tea', 'ITTM', 5, 1], ['Hibiscus Ice', 'IIHH', 5, 1], ['Mint Lemon', 'LLLM', 6, 1],
           ['Sunset Palmer', 'HTTL', 7, 2], ['Porch Swing', 'IPLM', 8, 2], ['Garden Party', 'HPLM', 8, 2], ['Georgia', 'ITHP', 8, 2]]},
  {name:'Coffee Shop', wall:'#2c4f42', tile:'#3f6b5a', accent:'#a9683a', glass:'mug', snack:'croissant', machine:'espresso',
   ing:[['G', 'Matcha', '#7fb53c', '#1d2f08', 9], ['C', 'Chocolate', '#a8482f', '#fff', 9], ['E', 'Espresso', '#3a1c10', '#fff', 7],
        ['M', 'Milk', '#f6cf98', '#4a2c10', 11], ['F', 'Foam', '#fffdf8', '#4a3a2c', 17, 'foam'], ['W', 'Hot water', '#6cc7f2', '#0c3346', 9]],
   drinks:[['Latte', 'EMMF', 4, 0], ['Americano', 'EEWW', 3, 0], ['Cappuccino', 'EMFF', 4, 0], ['Cortado', 'EEMM', 4, 0],
           ['Mocha', 'CEMF', 6, 1], ['Hot Chocolate', 'CCMF', 5, 1], ['Matcha Latte', 'GMMF', 6, 1], ['Macchiato', 'EEEF', 4, 1],
           ['Long Black', 'WWEE', 5, 2], ['Dirty Matcha', 'GMME', 8, 2], ['Choco Matcha', 'CGMF', 8, 2], ['Upside-Down', 'MMEF', 7, 2]]},
  {name:'Boba Bar', wall:'#4a3560', tile:'#6d5288', accent:'#a98bd6', glass:'tumbler', snack:'fruit', fruit:['#ffb02e', '#ff9320', '#ffc857'], machine:'taps',
   ing:[['P', 'Pearls', '#7a4a2e', '#fff', 12, 'pearls'], ['T', 'Black tea', '#b0561f', '#fff', 8], ['R', 'Taro', '#a98bd6', '#2a174a', 10],
        ['G', 'Mango', '#ffb02e', '#4d2d00', 10], ['M', 'Milk', '#fbe6c8', '#4a2c10', 11], ['C', 'Cream', '#fffdf8', '#4a3a2c', 17, 'foam']],
   drinks:[['Milk Tea', 'PTTM', 4, 0], ['Taro Milk', 'PRMM', 4, 0], ['Mango Milk', 'GGMM', 4, 0], ['Cream Tea', 'TTTC', 4, 0],
           ['Taro Cloud', 'PRRC', 5, 1], ['Mango Tea', 'PTTG', 5, 1], ['Tea Latte', 'TTMC', 5, 1], ['Mango Cloud', 'GGMC', 5, 1],
           ['Sunset Tea', 'GTTC', 7, 2], ['Taro Mango', 'PRGM', 8, 2], ['Royal Taro', 'TRMC', 8, 2], ['Boba Supreme', 'PTMC', 7, 2]]},
  {name:'Juice Bar', wall:'#56631f', tile:'#7a8a36', accent:'#ff9320', glass:'tumbler', snack:'fruit', fruit:['#ff9320', '#c2285f', '#ffa94a'], machine:'blender',
   ing:[['S', 'Greens', '#4f9d33', '#fff', 9], ['O', 'Orange', '#ff9320', '#4a2400', 9], ['A', 'Banana', '#ffdf5c', '#4b3d05', 11],
        ['B', 'Berry', '#c2285f', '#fff', 9], ['Y', 'Yogurt', '#fff6ea', '#4a3a2c', 13], ['N', 'Granola', '#c08a4a', '#2f1a05', 12, 'bits', ['#8a5a26', '#e0b272', '#6b3f18']]],
   drinks:[['Sunrise', 'OOBB', 4, 0], ['Green Machine', 'SSOO', 4, 0], ['Banana Cream', 'AAYY', 4, 0], ['Berry Bowl', 'BBYN', 4, 0],
           ['Tropic Green', 'SOAA', 5, 1], ['Orange Cream', 'OOYY', 4, 1], ['Berry Banana', 'ABBY', 5, 1], ['Breakfast Cup', 'BYYN', 5, 1],
           ['Rainbow', 'SOAB', 8, 2], ['Power Parfait', 'YNYN', 8, 2], ['Green Crunch', 'SSYN', 7, 2], ['Morning Mix', 'OAYN', 8, 2]]},
  {name:'Soda Fountain', wall:'#1d5b6e', tile:'#2f8198', accent:'#d4213f', glass:'tumbler', snack:'cupcake', machine:'taps',
   ing:[['R', 'Cherry', '#d4213f', '#fff', 8], ['K', 'Cola', '#4a1f14', '#fff', 9, 'fizz'], ['L', 'Lime', '#a6d93a', '#24380a', 9, 'fizz'],
        ['B', 'Blue Razz', '#3fa4f0', '#06263f', 9, 'fizz'], ['V', 'Vanilla', '#fbe3ae', '#4a2c10', 13, 'scoop'], ['W', 'Whip', '#fffdf8', '#4a3a2c', 17, 'whip']],
   drinks:[['Cola Float', 'KKVV', 4, 0], ['Cherry Cola', 'RKKK', 4, 0], ['Lime Rickey', 'LLLW', 4, 0], ['Blue Cream', 'BBVV', 4, 0],
           ['Cherry Float', 'RKVW', 6, 1], ['Dirty Soda', 'KKLV', 5, 1], ['Cherry Lime', 'RRLL', 4, 1], ['Blue Cloud', 'BBVW', 5, 1],
           ['Firework', 'RBVW', 8, 2], ['Swamp Water', 'KLBW', 8, 2], ['Shirley Swirl', 'RLLV', 7, 2], ['Black Cow', 'KVKW', 8, 2]]},
  {name:'Mocktail Lounge', wall:'#1f2a5a', tile:'#35468f', accent:'#e0457b', glass:'tumbler', snack:'fruit', fruit:['#ff9a2a', '#ffe15a', '#a6d93a'], machine:'taps',
   ing:[['G', 'Grenadine', '#d1203c', '#fff', 8], ['O', 'Orange', '#ff9a2a', '#4a2400', 9], ['P', 'Pineapple', '#ffe15a', '#4b3d05', 9],
        ['B', 'Blue', '#2f7fe6', '#fff', 8], ['S', 'Soda', '#c4ecf8', '#1b4356', 9, 'fizz'], ['C', 'Coconut', '#fffaf0', '#4a3a2c', 13]],
   drinks:[['Sunset', 'GOOO', 4, 0], ['Blue Lagoon', 'BBSS', 4, 0], ['Colada', 'PPCC', 4, 0], ['Orange Fizz', 'OOSS', 4, 0],
           ['Sunrise', 'GOPP', 5, 1], ['Blue Colada', 'PBCC', 5, 1], ['Pink Cloud', 'GSSC', 5, 1], ['Island Fizz', 'OPPS', 5, 1],
           ['Deep Sea', 'BBSC', 7, 2], ['Beach Day', 'PBSC', 8, 2], ['Flamingo', 'GPSC', 8, 2], ['Traffic Light', 'GOPB', 8, 2]]},
  {name:'Sundae Bar', wall:'#8a3a5c', tile:'#b05a7e', accent:'#f2719a', glass:'sundae', snack:'cupcake', machine:'freezer',
   ing:[['U', 'Fudge', '#4b2416', '#fff', 9, 'sauce'], ['S', 'Berry', '#f27fa3', '#4a0f26', 10, 'scoop'], ['C', 'Caramel', '#d98a25', '#321a00', 8, 'sauce'],
        ['V', 'Vanilla', '#fdeabb', '#4a2c10', 15, 'scoop'], ['N', 'Sprinkles', '#ffd3e4', '#5a1f3a', 12, 'bits', ['#3fa4f0', '#ff9320', '#7fb53c', '#d4213f']], ['W', 'Whip', '#fffdf8', '#4a3a2c', 17, 'whip']],
   drinks:[['Hot Fudge', 'UVVW', 4, 0], ['Berry Cup', 'SSVV', 4, 0], ['Caramel Cup', 'CVVW', 4, 0], ['Fudge Cup', 'UUVV', 4, 0],
           ['Neapolitan', 'USVV', 5, 1], ['Turtle', 'UCVW', 6, 1], ['Party Cup', 'VVNW', 5, 1], ['Pink Parfait', 'SVSV', 6, 1],
           ['Birthday', 'SVNW', 8, 2], ['Crunch Cup', 'CVNW', 8, 2], ['Confetti', 'VNVN', 8, 2], ['The Works', 'USCW', 8, 2]]},
];
